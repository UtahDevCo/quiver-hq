package pdfomr

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/model"
	"github.com/quiver-hq/quiver-guitar/internal/pdfomr/sheettest"
)

func sheet(t *testing.T, bars ...int) string {
	t.Helper()
	if _, err := findBinary("/opt/homebrew/bin/pdftoppm", "pdftoppm"); err != nil {
		t.Skip("pdftoppm not installed on host")
	}
	path := filepath.Join(t.TempDir(), "sheet.pdf")
	if err := os.WriteFile(path, sheettest.PDF(bars...), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestFindPrintedBars(t *testing.T) {
	music, err := FindPrintedBars(t.Context(), sheet(t, 3, 4, 1))
	if err != nil {
		t.Fatal(err)
	}
	if want := []PrintedPage{{Width: 1700, Height: 2200}}; !reflect.DeepEqual(music.Pages, want) {
		t.Errorf("pages: %+v", music.Pages)
	}
	var places []string
	for _, b := range music.Bars {
		places = append(places, fmt.Sprintf("%d:%d", b.Line, b.Pos))
		if b.Whole || b.Page != 1 || b.X1 <= b.X0 || b.Y1 <= b.Y0 {
			t.Errorf("box: %+v", b)
		}
	}
	if got := strings.Join(places, " "); got != "1:0 1:1 1:2 2:0 2:1 2:2 2:3 3:0" {
		t.Errorf("bars: %s", got)
	}
	// Bar 2 of the first line runs from a third of the way along the staff to two thirds.
	if b := music.Bars[1]; max(b.X0-611, 611-b.X0) > 4 || max(b.X1-1083, 1083-b.X1) > 4 {
		t.Errorf("bar 2: %+v", b)
	}
}

func TestLinesWithoutBarlinesTakeTheUsualCount(t *testing.T) {
	got := guessWholeLines([]PrintedBar{{Line: 1}, {Line: 1, Pos: 1}, {Line: 2, Whole: true}, {Line: 3}, {Line: 3, Pos: 1}})
	want := []PrintedBar{{Line: 1}, {Line: 1, Pos: 1}, {Line: 2, Whole: true}, {Line: 2, Pos: 1, Whole: true}, {Line: 3}, {Line: 3, Pos: 1}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v", got)
	}
}

func TestRereadBar(t *testing.T) {
	path := sheet(t, 3, 4)
	var asked struct {
		Input []struct{ Type, Text, Data string }
		Gen   struct {
			Thinking string `json:"thinking_level"`
		} `json:"generation_config"`
	}
	answer := `[\"8t 1/2 ^G ~sun\",\"8t 1/0\",\"8t 2/3\",\"2. 6/3\"]`
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&asked)
		_, _ = io.WriteString(w, `{"steps":[{"content":[{"type":"text","text":"{\"sections\":[{\"measures\":[`+answer+`]}]}"}]}],"usage":{"total_input_tokens":2000,"total_output_tokens":100}}`)
	}))
	defer provider.Close()
	t.Setenv("GEMINI_API_BASE_URL", provider.URL)

	music, err := FindPrintedBars(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	question := BarQuestion{
		Bar: music.Bars[4], Time: model.TimeSignature{Numerator: 3, Denominator: 4},
		Tuning: model.StandardTunings["drop-d"], Note: "the bass is wrong", Harder: true,
	}
	read := func() (*model.Measure, *model.TranscriptionUsage, error) {
		return RereadBar(t.Context(), "gemini", "key", "gemini-4-hydrogen", path, question)
	}
	bar, usage, err := read()
	if err != nil {
		t.Fatal(err)
	}
	want := &model.Measure{Line: 2, Chord: "G", Beats: []model.Beat{
		{Duration: 8, Triplet: true, Chord: "G", Lyric: "sun", Notes: []model.Note{{String: 1, Fret: 2, MIDI: 66}}},
		{Duration: 8, Triplet: true, Notes: []model.Note{{String: 1, Fret: 0, MIDI: 64}}},
		{Duration: 8, Triplet: true, Notes: []model.Note{{String: 2, Fret: 3, MIDI: 62}}},
		{Duration: 2, Dotted: true, Notes: []model.Note{{String: 6, Fret: 3, MIDI: 41}}},
	}}
	if !reflect.DeepEqual(bar, want) {
		t.Errorf("bar:\n got %+v\nwant %+v", bar, want)
	}
	if usage.InputTokens != 2000 || usage.OutputTokens != 100 || usage.EstimatedCostUSD <= 0 {
		t.Errorf("usage: %+v", usage)
	}
	if asked.Gen.Thinking != "high" {
		t.Errorf("thinking: %q", asked.Gen.Thinking)
	}
	var text, picture string
	for _, part := range asked.Input {
		text += part.Text
		picture += part.Data
	}
	for _, part := range []string{"the bass is wrong", "3/4", "E B G D A D", "exactly one measure", "red numbers"} {
		if !strings.Contains(text, part) {
			t.Errorf("the request doesn't say %q", part)
		}
	}
	img, err := png.DecodeConfig(base64.NewDecoder(base64.StdEncoding, strings.NewReader(picture)))
	if err != nil {
		t.Fatal(err)
	}
	// Room is added on both sides for the string numbers.
	if bar := 2 * (music.Bars[4].X1 - music.Bars[4].X0 + 28); img.Width <= bar || img.Width > bar+100 {
		t.Errorf("the picture is %d wide for a bar of %d", img.Width, bar)
	}

	answer = ""
	if _, usage, err := read(); err != ErrEmptyBar || usage.InputTokens != 2000 {
		t.Errorf("empty bar: %v %+v", err, usage)
	}
}

func TestLinesSentToTheAIHaveTheirStringsNumbered(t *testing.T) {
	dir := t.TempDir()
	pages, err := RenderPagesToPNGAtDPI(sheet(t, 3, 4), 1, 1, layoutDPI, dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, number := range []bool{false, true} {
		strips, err := slicePage(pages[0], dir, "line", number)
		if err != nil || len(strips) != 2 {
			t.Fatalf("%d lines, %v", len(strips), err)
		}
		for i, s := range strips {
			img, err := readPNG(s.path)
			if err != nil {
				t.Fatal(err)
			}
			red := [2]int{}
			for y := range img.Bounds().Dy() {
				for x := range img.Bounds().Dx() {
					if img.At(x, y) == labelInk {
						red[x*2/img.Bounds().Dx()]++
					}
				}
			}
			if s.numbered != number || (red[0] > 0) != number || red[0] != red[1] || (img.Bounds().Dx() > 1700) != number {
				t.Errorf("line %d, numbered %v: %v, ink %v, width %d", i+1, number, s.numbered, red, img.Bounds().Dx())
			}
		}
	}
	plain := buildOMRStripPrompt(model.SongbookTOCEntry{}, 1, 1, 1, 1, true, false, false, nil)
	numbered := buildOMRStripPrompt(model.SongbookTOCEntry{}, 1, 1, 1, 1, true, false, true, nil)
	if strings.Contains(plain, stringNumbers) || !strings.Contains(numbered, stringNumbers) {
		t.Error("the numbers are explained only when they're there")
	}
}

func readPNG(path string) (image.Image, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return png.Decode(f)
}
