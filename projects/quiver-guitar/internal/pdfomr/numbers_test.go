package pdfomr

import (
	"image"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/model"
	"github.com/quiver-hq/quiver-guitar/internal/pdfomr/sheettest"
)

func TestNotesAreReadFromTheTAB(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sheet.pdf")
	pdf := sheettest.PDFWithNumbers([]sheettest.Number{
		{Line: 1, String: 6, X: 100, Text: "3"}, {Line: 1, String: 1, X: 100, Text: "0"}, {Line: 1, String: 3, X: 100, Text: "2"},
		{Line: 1, String: 3, X: 150, Text: "12"}, {Line: 1, String: 4, X: 200, Text: "7"}, {Line: 1, String: 2, X: 400, Text: "5"},
	}, 2)
	if err := os.WriteFile(path, pdf, 0o600); err != nil {
		t.Fatal(err)
	}
	img, err := renderPage(t.Context(), path, 1, layoutDPI, image.Rectangle{})
	if err != nil {
		t.Skip(err)
	}
	ink := newInkMap(img)
	systems := findSystems(img, ink)
	if len(systems) != 1 {
		t.Fatalf("%d lines of music", len(systems))
	}
	got := describeNotes(readLine(img, ink, barsOnLine(ink, systems[0], 0, 0)))
	want := "Bar 1: 1/0 3/2 6/3 | 3/12 | 4/7\nBar 2: 2/5\n"
	if !strings.HasSuffix(got, want) {
		t.Errorf("got %q, want it to end %q", got, want)
	}
}

func TestSameNotes(t *testing.T) {
	note := func(str, fret int, how string) model.Note { return model.Note{String: str, Fret: fret, Technique: how} }
	beat := func(notes ...model.Note) model.Beat { return model.Beat{Duration: 8, Notes: notes} }
	printed := []column{{{str: 6, fret: "3"}, {str: 1, fret: "0"}}, {{str: 2, fret: "1", optional: true}}, {{str: 3, fret: ""}}}
	for name, test := range map[string]struct {
		read []model.Beat
		want bool
	}{
		"the same":                      {[]model.Beat{beat(note(1, 0, ""), note(6, 3, "")), beat(note(2, 1, "")), beat(note(3, 9, ""))}, true},
		"rests don't count":             {[]model.Beat{beat(note(1, 0, ""), note(6, 3, "")), beat(), beat(note(2, 1, "")), beat(note(3, 9, ""))}, true},
		"a grace note can be left out":  {[]model.Beat{beat(note(1, 0, ""), note(6, 3, "")), beat(note(3, 9, ""))}, true},
		"a tied note needs no number":   {[]model.Beat{beat(note(1, 0, ""), note(6, 3, "")), beat(note(6, 3, "t")), beat(note(3, 9, ""))}, true},
		"the wrong string":              {[]model.Beat{beat(note(1, 0, ""), note(5, 3, "")), beat(note(3, 9, ""))}, false},
		"the wrong fret":                {[]model.Beat{beat(note(1, 0, ""), note(6, 2, "")), beat(note(3, 9, ""))}, false},
		"a missing note":                {[]model.Beat{beat(note(1, 0, ""), note(6, 3, ""))}, false},
		"a note that isn't on the page": {[]model.Beat{beat(note(1, 0, ""), note(6, 3, "")), beat(note(3, 9, "")), beat(note(3, 9, ""))}, false},
		"notes together that are apart": {[]model.Beat{beat(note(1, 0, ""), note(6, 3, ""), note(3, 9, ""))}, false},
	} {
		if got := sameNotes(readColumns(test.read), printed); got != test.want {
			t.Errorf("%s: %v", name, got)
		}
	}
}
