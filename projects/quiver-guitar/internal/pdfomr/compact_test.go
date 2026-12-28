package pdfomr

import (
	"context"
	"image"
	"image/color"
	"image/draw"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"sync/atomic"
	"testing"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func TestParseCompactBeat(t *testing.T) {
	for text, want := range map[string]geminiOMRBeat{
		"8. 2/1h 3/0 ^F#m7 ~oh my": {Duration: 8, Dotted: true, Chord: "F#m7", Lyric: "oh my", Notes: []geminiOMRNote{{String: 2, Fret: 1, Technique: "h"}, {String: 3}}},
		"8? 2/1":                   {Duration: 8, Guessed: true, Notes: []geminiOMRNote{{String: 2, Fret: 1}}},
		"4":                        {Duration: 4, Notes: []geminiOMRNote{}},
		"16 5/x 1/12nh":            {Duration: 16, Notes: []geminiOMRNote{{String: 5, Technique: "x"}, {String: 1, Fret: 12, Technique: "nh"}}},
	} {
		if got, err := parseCompactBeat(text); err != nil || !reflect.DeepEqual(got, want) {
			t.Errorf("%q: %+v %v", text, got, err)
		}
	}
	if _, err := parseCompactBeat("~lyric"); err == nil {
		t.Error("a beat without a duration should fail")
	}
}

func TestBusyProviderIsAskedAgain(t *testing.T) {
	if _, err := findBinary("/opt/homebrew/bin/pdftoppm", "pdftoppm"); err != nil {
		t.Skip("pdftoppm not installed on host")
	}
	var calls int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if atomic.AddInt32(&calls, 1) == 1 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		_, _ = io.WriteString(w, `{"steps":[{"content":[{"type":"text","text":"{\"sections\":[{\"measures\":[[\"1 6/0\"]]}]}"}]}]}`)
	}))
	defer provider.Close()
	base, wait := geminiAPIBaseURL, retryWait
	geminiAPIBaseURL, retryWait = provider.URL, time.Millisecond
	defer func() { geminiAPIBaseURL, retryWait = base, wait }()

	src := filepath.Join(t.TempDir(), "song.pdf")
	if err := os.WriteFile(src, buildMinimalMultiPagePDF(1), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := TranscribePDFWithGemini(context.Background(), "key", "gemini-4-hydrogen", src, model.SongbookTOCEntry{}); err != nil || calls != 2 {
		t.Fatalf("%v after %d calls", err, calls)
	}
}

func TestContentsReadingReportsItsCost(t *testing.T) {
	if _, err := findBinary("/opt/homebrew/bin/pdftoppm", "pdftoppm"); err != nil {
		t.Skip("pdftoppm not installed on host")
	}
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"steps":[{"content":[{"type":"text","text":"sorry"}]}],"usage":{"total_input_tokens":1000,"total_output_tokens":400,"total_thought_tokens":100}}`)
	}))
	defer provider.Close()
	base := geminiAPIBaseURL
	geminiAPIBaseURL = provider.URL
	defer func() { geminiAPIBaseURL = base }()

	src := filepath.Join(t.TempDir(), "book.pdf")
	if err := os.WriteFile(src, buildMinimalMultiPagePDF(14), 0o600); err != nil {
		t.Fatal(err)
	}
	songs, usage := ExtractTOC(src, "book.pdf", 14, "key", "")
	want := &model.TranscriptionUsage{Model: "gemini-4-hydrogen", PagesProcessed: 8, InputTokens: 1000, OutputTokens: 500, TotalTokens: 1500, EstimatedCostUSD: 0.00525}
	if len(songs) != 1 || !reflect.DeepEqual(usage, want) {
		t.Fatalf("%d songs, usage %+v", len(songs), usage)
	}
}

func TestTabSystems(t *testing.T) {
	ink := color.RGBA{A: 255}
	// Staff and TAB are 90 rows apart with nothing joining them, as on a faded scan.
	page := func(withTab ...bool) inkMap {
		img := image.NewRGBA(image.Rect(0, 0, 1000, 1400))
		draw.Draw(img, img.Bounds(), image.White, image.Point{}, draw.Src)
		drawFilledRect(img, 300, 20, 400, 60, ink)
		for s, tab := range withTab {
			top := 200 + s*400
			for i := range 5 {
				drawHLine(img, 60, 940, top+i*10, ink)
			}
			for i := 0; tab && i < 6; i++ {
				drawHLine(img, 60, 940, top+130+i*13, ink)
			}
		}
		return newInkMap(img)
	}
	for name, c := range map[string]struct {
		tabs  []bool
		want  []system
		staff bool
	}{
		"each staff keeps its TAB":      {[]bool{true, true}, []system{{yBand: yBand{200, 396}, tab: yBand{330, 395}}, {yBand: yBand{600, 796}, tab: yBand{730, 795}}}, true},
		"a staff missing its TAB stays": {[]bool{true, false, true}, []system{{yBand: yBand{200, 396}, tab: yBand{330, 395}}, {yBand: yBand{600, 641}, noTab: true}, {yBand: yBand{1000, 1196}, tab: yBand{1130, 1195}}}, true},
		"an advert has no music":        {nil, nil, false},
	} {
		if got, staff := tabSystems(page(c.tabs...)); !reflect.DeepEqual(got, c.want) || staff != c.staff {
			t.Errorf("%s: %v %v", name, got, staff)
		}
	}

}
