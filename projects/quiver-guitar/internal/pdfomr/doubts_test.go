package pdfomr

import (
	"context"
	"errors"
	"image"
	"image/color"
	"image/draw"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func readOf(firstBar, bars int) *geminiOMRPayload {
	measures := make([]geminiOMRMeasure, bars)
	for i := range measures {
		measures[i].Beats = []geminiOMRBeat{{Duration: 1, Notes: []geminiOMRNote{{String: 1}}}}
	}
	return &geminiOMRPayload{FirstBar: flexInt(firstBar), Sections: []geminiOMRSection{{Measures: measures}}}
}

func TestMarkDoubts(t *testing.T) {
	const ok, guessed, missing, count = "", model.CheckGuessed, model.CheckMissing, model.CheckCount
	for name, c := range map[string]struct {
		reads []stripRead
		want  []string
	}{
		"numbers agree":                       {[]stripRead{{payload: readOf(1, 2)}, {payload: readOf(3, 1)}}, []string{ok, ok, ok}},
		"a skipped bar is flagged":            {[]stripRead{{payload: readOf(1, 2)}, {payload: readOf(4, 1)}}, []string{ok, count, ok}},
		"an unread line keeps its length":     {[]stripRead{{payload: readOf(1, 2)}, {}, {payload: readOf(6, 1)}}, []string{ok, ok, missing, missing, missing, ok}},
		"an unread line without numbers":      {[]stripRead{{payload: readOf(0, 1)}, {}}, []string{ok, missing}},
		"solid damage that hid no bars":       {[]stripRead{{payload: readOf(1, 2)}, {}, {payload: readOf(3, 1)}}, []string{ok, ok, ok}},
		"a line without TAB is guesswork":     {[]stripRead{{payload: readOf(1, 1), noTab: true}}, []string{guessed}},
		"a misread bar number changes little": {[]stripRead{{payload: readOf(1, 1)}, {payload: readOf(190, 1)}}, []string{ok, ok}},
	} {
		markDoubts(c.reads)
		var sections []geminiOMRSection
		for _, r := range c.reads {
			sections = append(sections, r.payload.Sections...)
		}
		stitched, _ := stitchAndNormalizeSections(sections, nil)
		var got []string
		for _, s := range stitched {
			for _, m := range s.Measures {
				got = append(got, m.Check)
			}
		}
		if !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: %q", name, got)
		}
	}
}

func TestSolidDamageTallEnoughToHideMusic(t *testing.T) {
	page := func(greyFrom int) inkMap {
		img := image.NewRGBA(image.Rect(0, 0, 100, 1000))
		draw.Draw(img, img.Bounds(), image.White, image.Point{}, draw.Src)
		drawFilledRect(img, 0, greyFrom, 100, 1000-greyFrom, color.RGBA{128, 128, 128, 255})
		return newInkMap(img)
	}
	line := system{yBand: yBand{100, 300}}
	hidden := func(from int) system { return system{yBand: yBand{from, 1000}, lost: true} }
	for name, c := range map[string]struct {
		greyFrom int
		systems  []system
		want     []system
	}{
		"a system's worth":  {700, []system{line}, []system{line, hidden(700)}},
		"only a margin":     {900, []system{line}, []system{line}},
		"most of the page":  {300, nil, []system{hidden(300)}},
		"a page with a bit": {700, nil, nil},
	} {
		if got := withLostMusic(page(c.greyFrom), c.systems); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

func TestAskUntilRead(t *testing.T) {
	wait := retryWait
	retryWait = time.Millisecond
	defer func() { retryWait = wait }()
	perMinute := &apiError{"gemini", 429, `{"quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier","retryDelay": "0.01s"}`}
	perDay := &apiError{"gemini", 429, `{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier","retryDelay": "30s"}`}
	perDayInWords := &apiError{"gemini", 429, `{"error":{"message":"Rate limit exceeded for model gemini-4-hydrogen (limit: 20 requests per day on Free Tier). Please retry in 10h55m50s or upgrade your tier.","code":"too_many_requests"}}`}
	for name, c := range map[string]struct {
		err   error
		calls int
	}{
		"a limit per minute is waited out": {perMinute, 6},
		"a limit per day is final":         {perDay, 1},
		"a daily limit in words is final":  {perDayInWords, 1},
		"a refused key is final":           {&apiError{"gemini", http.StatusForbidden, ""}, 1},
		"a busy service is asked again":    {&apiError{"gemini", 503, ""}, 5},
		"a garbled answer gets one retry":  {errors.New("decode"), 2},
	} {
		calls := 0
		_, spent, err := askUntilRead(context.Background(), newQueue(8), func(time.Time) {}, func() (*geminiOMRPayload, geminiBatchUsage, error) {
			calls++
			return nil, geminiBatchUsage{InputTokens: 10}, c.err
		})
		if calls != c.calls || spent.InputTokens != 10*calls || !errors.Is(err, c.err) {
			t.Errorf("%s: %d calls, %+v, %v", name, calls, spent, err)
		}
	}
	if n, ok := FreeDailyAllowance(perDayInWords); n != 20 || !ok || !IsDailyLimit(perDayInWords) {
		t.Errorf("free allowance %d %v", n, ok)
	}
	if !IsDailyLimit(perDay) || IsDailyLimit(perMinute) {
		t.Error("only the limit per day should read as one")
	}
}

func TestQueueSlowsDownOncePerBurst(t *testing.T) {
	q := newQueue(8)
	for range 8 {
		q.slowDown(20 * time.Millisecond)
	}
	if q.limit != 4 {
		t.Fatalf("limit %d", q.limit)
	}
	start := time.Now()
	if err := q.enter(context.Background()); err != nil || time.Since(start) < 15*time.Millisecond {
		t.Fatalf("%v after %v", err, time.Since(start))
	}
}

func TestOneUnreadablePageDoesNotSinkTheSong(t *testing.T) {
	if _, err := findBinary("/opt/homebrew/bin/pdftoppm", "pdftoppm"); err != nil {
		t.Skip("pdftoppm not installed on host")
	}
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if strings.Contains(string(body), "on page 1 of 5") {
			_, _ = io.WriteString(w, `{"steps":[{"content":[{"type":"text","text":"not json"}]}]}`)
			return
		}
		_, _ = io.WriteString(w, `{"steps":[{"content":[{"type":"text","text":"{\"keySignature\":\"D\",\"sections\":[{\"measures\":[[\"1 6/0\"]]}]}"}]}]}`)
	}))
	defer provider.Close()
	base, wait := geminiAPIBaseURL, retryWait
	geminiAPIBaseURL, retryWait = provider.URL, time.Millisecond
	defer func() { geminiAPIBaseURL, retryWait = base, wait }()

	src := filepath.Join(t.TempDir(), "song.pdf")
	if err := os.WriteFile(src, buildMinimalMultiPagePDF(5), 0o600); err != nil {
		t.Fatal(err)
	}
	song, err := TranscribePDFWithGemini(context.Background(), "key", "gemini-4-hydrogen", src, model.SongbookTOCEntry{})
	if err != nil {
		t.Fatal(err)
	}
	var checks []string
	for _, s := range song.Sections {
		for _, m := range s.Measures {
			checks = append(checks, m.Check)
		}
	}
	if want := []string{model.CheckMissing, "", "", "", ""}; !reflect.DeepEqual(checks, want) || song.KeySignature != "D" {
		t.Fatalf("checks %q, key %q", checks, song.KeySignature)
	}
}
