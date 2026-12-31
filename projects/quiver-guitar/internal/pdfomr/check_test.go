package pdfomr

import (
	"context"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

// bar reads beats written as the AI writes them, split by commas.
func bar(t *testing.T, beats string) *geminiOMRMeasure {
	t.Helper()
	m := &geminiOMRMeasure{}
	for _, text := range strings.Split(beats, ",") {
		b, err := parseCompactBeat(strings.TrimSpace(text))
		if err != nil {
			t.Fatal(err)
		}
		m.Beats = append(m.Beats, b)
	}
	return m
}

func lineOf(t *testing.T, bars ...string) lineCheck {
	l := lineCheck{bars: make([]PrintedBar, len(bars))}
	for _, b := range bars {
		m := bar(t, b)
		l.read = append(l.read, m)
		l.printed = append(l.printed, readColumns(beatsOf(m)))
	}
	return l
}

func TestFindDoubtful(t *testing.T) {
	full, short, long := "2 1/0, 2 1/3", "4 1/0", "2 1/0, 2 1/3, 4 1/5"
	line := func() lineCheck { return lineOf(t, full, full, full) }
	odd := lineOf(t, full, long, full)
	wrongNote := line()
	wrongNote.printed[1] = []column{{{str: 1, fret: "2"}}, {{str: 1, fret: "3"}}}
	missingBar := line()
	missingBar.read = missingBar.read[:2]
	unread := line()
	unread.printed = nil
	tests := map[string]struct {
		lines []lineCheck
		want  []doubtfulBar
	}{
		"all fine":                     {[]lineCheck{line(), line()}, nil},
		"too long":                     {[]lineCheck{line(), odd, line()}, []doubtfulBar{{1, 1, 16}}},
		"wrong note":                   {[]lineCheck{wrongNote}, []doubtfulBar{{0, 1, 16}}},
		"pickup and last bar":          {[]lineCheck{lineOf(t, short, full), line(), lineOf(t, full, short)}, nil},
		"two bars in another time":     {[]lineCheck{line(), lineOf(t, full, short, short), line()}, nil},
		"bars can't be told apart":     {[]lineCheck{line(), missingBar}, nil},
		"numbers couldn't be made out": {[]lineCheck{unread}, nil},
	}
	for name, tt := range tests {
		if got := findDoubtful(tt.lines); !reflect.DeepEqual(got, tt.want) {
			t.Errorf("%s: got %v, want %v", name, got, tt.want)
		}
	}
}

func TestSecondLookIsKeptOnlyWhenBetter(t *testing.T) {
	printed := []column{{{str: 1, fret: "0"}}, {{str: 1, fret: "3"}}}
	tests := map[string]struct{ first, again, want, check string }{
		"right notes win":              {"2 1/0 ~la, 2 2/3", "2 1/0, 2 1/3", "2 1/0 ~la, 2 1/3", ""},
		"right length wins":            {"2 1/0, 1 1/3", "2 1/0, 2 1/3", "2 1/0, 2 1/3", ""},
		"worse is dropped":             {"2 1/0, 1 1/3", "2 1/0, 2 1/4", "2 1/0, 1 1/3", ""},
		"both wrong":                   {"2 1/0, 2 1/4", "2 1/0, 2 1/5", "2 1/0, 2 1/4", model.CheckNotes},
		"two readings against our own": {"2 1/0, 2 1/4", "2 1/0, 2 1/4", "2 1/0, 2 1/4", ""},
		"no answer":                    {"2 1/0, 2 1/4", "", "2 1/0, 2 1/4", model.CheckNotes},
	}
	for name, tt := range tests {
		l := lineCheck{read: []*geminiOMRMeasure{bar(t, tt.first)}, printed: [][]column{printed}}
		var again *geminiOMRMeasure
		if tt.again != "" {
			again = bar(t, tt.again)
		}
		l.settle(doubtfulBar{usual: 16}, again)
		want := bar(t, tt.want)
		want.Check = tt.check
		if !reflect.DeepEqual(l.read[0], want) {
			t.Errorf("%s: got %+v, want %+v", name, l.read[0], want)
		}
	}
}

func TestBusyFlexTierFallsBackToTheUsualPrice(t *testing.T) {
	var asked []bool
	call := func(_ context.Context, how effort) (*geminiOMRPayload, geminiBatchUsage, error) {
		asked = append(asked, how.flex)
		if how.flex {
			return nil, geminiBatchUsage{}, &apiError{status: http.StatusServiceUnavailable}
		}
		return &geminiOMRPayload{}, geminiBatchUsage{}, nil
	}
	tier := newFlexTier("gemini", "gemini-helium")
	for range flexMisses + 2 {
		if _, _, err := tier.ask(context.Background(), "low", patienceForLine, call); err != nil {
			t.Fatal(err)
		}
	}
	flex := 0
	for _, f := range asked {
		if f {
			flex++
		}
	}
	if flex != flexMisses || len(asked) != 2*flexMisses+2 {
		t.Errorf("asked the cheap tier %d times of %d", flex, len(asked))
	}
	capped := &apiError{status: http.StatusTooManyRequests, body: "to prevent exceeding its monthly spending cap"}
	if !IsSpendingCap(capped) || flexTooBusy(capped) {
		t.Error("the spending cap covers both tiers")
	}
	asked = nil
	_, _, _ = newFlexTier("gemini", "gemini-4-hydrogen").ask(context.Background(), "low", patienceForLine, call)
	if !reflect.DeepEqual(asked, []bool{false}) {
		t.Errorf("hydrogen was asked with flex: %v", asked)
	}
}
