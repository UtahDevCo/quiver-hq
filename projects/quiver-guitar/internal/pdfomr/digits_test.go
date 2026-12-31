package pdfomr

import (
	"cmp"
	"context"
	"encoding/json"
	"image"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
)

// testBar is one bar of the private test pages, with where its TAB lies.
type testBar struct {
	pdf             string
	page, line, pos int
	img             *image.RGBA
	ink             inkMap
	x0, x1          int
	left, right     yBand
	words           []printedWord
}

type printedWord struct {
	text string
	x, y float64
}

var wordInPDF = regexp.MustCompile(`<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</word>`)

// exactPDFs were exported by Guitar Pro, which stores every fret number as text.
var exactPDFs = []string{"ogden", "paranoid"}

// testBars finds every bar on the test pages. The positions in checked-numbers.json are from pages as
// they were scanned.
func testBars(t *testing.T, straight bool) []testBar {
	files, _ := filepath.Glob(filepath.Join(privatePages(t), "pdf", "*.pdf"))
	var bars []testBar
	var mu sync.Mutex
	var wg sync.WaitGroup
	turns := make(chan struct{}, 6)
	for _, file := range files {
		name := strings.TrimSuffix(filepath.Base(file), ".pdf")
		if name == "morethanwords" {
			continue
		}
		for page := 1; page <= DetectPageCount(file); page++ {
			wg.Go(func() {
				turns <- struct{}{}
				defer func() { <-turns }()
				img, err := renderPage(context.Background(), file, page, layoutDPI, image.Rectangle{})
				if err != nil {
					t.Error(err)
					return
				}
				var words []printedWord
				if slices.Contains(exactPDFs, name) {
					n := strconv.Itoa(page)
					raw, err := exec.Command("pdftotext", "-bbox", "-f", n, "-l", n, file, "-").Output()
					if err != nil {
						t.Error(err)
						return
					}
					for _, w := range wordInPDF.FindAllSubmatch(raw, -1) {
						at := func(i int) float64 { v, _ := strconv.ParseFloat(string(w[i]), 64); return v * layoutDPI / 72 }
						words = append(words, printedWord{string(w[5]), (at(1) + at(3)) / 2, (at(2) + at(4)) / 2})
					}
				}
				ink := newInkMap(img)
				if straight {
					img, ink, _ = straightPage(img)
				}
				for i, sys := range findSystems(img, ink) {
					for _, b := range barsOnLine(ink, sys, page, i+1) {
						x0, x1 := b.musicEnds()
						mu.Lock()
						bars = append(bars, testBar{name, page, i + 1, b.Pos, img, ink, x0, x1, b.left, b.right, words})
						mu.Unlock()
					}
				}
			})
		}
	}
	wg.Wait()
	slices.SortFunc(bars, func(a, b testBar) int {
		return cmp.Or(cmp.Compare(a.pdf, b.pdf), a.page-b.page, a.line-b.line, a.pos-b.pos)
	})
	return bars
}

type checkedNumber struct {
	PDF          string
	Line, Str, X int
	Fret         string // empty for something that isn't a number, ? for a number stuck to something else
}

func checkedNumbers(t *testing.T) []checkedNumber {
	raw, err := os.ReadFile(filepath.Join(privatePages(t), "checked-numbers.json"))
	if err != nil {
		t.Fatal(err)
	}
	var all []checkedNumber
	if err := json.Unmarshal(raw, &all); err != nil {
		t.Fatal(err)
	}
	return all
}

// labelledGlyphs cuts out every character on the test pages whose reading is known.
func labelledGlyphs(t *testing.T) map[string][]glyph {
	checked := checkedNumbers(t)
	known := map[string][]glyph{}
	for _, b := range testBars(t, false) {
		space := tabSpace(b.left, b.right)
		var groups [][]piece
		for _, p := range findPieces(b.ink, b.x0, b.x1, b.left, b.right) {
			if n := len(groups); n > 0 {
				last := groups[n-1][len(groups[n-1])-1]
				if last.str == p.str && float64(p.box.Min.X-last.box.Max.X) < space*0.3 {
					groups[n-1] = append(groups[n-1], p)
					continue
				}
			}
			groups = append(groups, []piece{p})
		}
		for _, g := range groups {
			box := g[0].box.Union(g[len(g)-1].box)
			label := "?"
			if len(b.words) > 0 {
				label = ""
				for _, w := range b.words {
					if w.x >= float64(box.Min.X-2) && w.x <= float64(box.Max.X+2) && w.y >= float64(box.Min.Y-3) && w.y <= float64(box.Max.Y+3) {
						label = w.text
					}
				}
			}
			for _, c := range checked {
				if c.PDF == b.pdf && c.Line == b.line && c.Str == g[0].str && absInt(c.X-(box.Min.X+box.Max.X)/2) <= 3 {
					label = c.Fret
				}
			}
			if label == "" {
				label = strings.Repeat(string(notDigit), len(g))
			}
			if label == "?" || len(label) != len(g) || strings.Trim(label, "0123456789X()~") != "" {
				continue
			}
			book, _, _ := strings.Cut(b.pdf, "-")
			for i, p := range g {
				one := glyphAt(b.img, p.box)
				one.Char = label[i]
				known[book] = append(known[book], one)
			}
		}
	}
	return known
}

// typefaces reads single characters drawn in common fonts, named by character ("L" and "R" are the
// brackets), so that a book never seen before can still be read.
func typefaces(t *testing.T) []glyph {
	files, _ := filepath.Glob(filepath.Join(privatePages(t), "fonts", "*.png"))
	var all []glyph
	for _, file := range files {
		img, err := readPNG(file)
		if err != nil {
			t.Fatal(err)
		}
		ink := newInkMap(img)
		plain := image.NewRGBA(image.Rect(0, 0, ink.w, ink.h))
		var box image.Rectangle
		for y := range ink.h {
			for x := range ink.w {
				plain.Set(x, y, img.At(x, y))
				if ink.dark[y*ink.w+x] {
					box = box.Union(image.Rect(x, y, x+1, y+1))
				}
			}
		}
		if box.Empty() {
			continue
		}
		g := glyphAt(plain, box)
		g.Char = strings.NewReplacer("L", "(", "R", ")").Replace(filepath.Base(file)[:1])[0]
		all = append(all, g)
	}
	return all
}

// TestLearnDigits rewrites digits.bin from the private test pages:
//
//	OMR_LEARN=1 go test ./internal/pdfomr -run TestLearnDigits
func TestLearnDigits(t *testing.T) {
	if os.Getenv("OMR_LEARN") == "" {
		t.Skip("rewrites digits.bin")
	}
	keep := typefaces(t)
	seen := labelledGlyphs(t)
	total := 0
	for _, book := range []string{"beatles", "pop", "ogden", "paranoid"} {
		for _, g := range seen[book] {
			total++
			// Another copy of a character that's already known teaches nothing.
			if char, apart, _ := g.nearest(keep); char != g.Char || apart > 0.09 {
				keep = append(keep, g)
			}
		}
	}
	var packed []byte
	for _, g := range keep {
		packed = append(packed, g.pack()...)
	}
	if err := os.WriteFile("digits.bin", packed, 0o644); err != nil {
		t.Fatal(err)
	}
	t.Logf("kept %d of %d characters, %d bytes", len(keep), total, len(packed))
}

// TestUnseenBook scores the digits of each test book using only the others.
func TestUnseenBook(t *testing.T) {
	seen := labelledGlyphs(t)
	fonts := typefaces(t)
	for _, book := range []string{"beatles", "pop", "ogden", "paranoid"} {
		known := slices.Clone(fonts)
		for other, glyphs := range seen {
			if other != book {
				known = append(known, glyphs...)
			}
		}
		sure, sureWrong, unsure, junk := 0, 0, 0, 0
		for _, g := range seen[book] {
			char, _, certain := g.nearest(known)
			switch {
			case g.Char == notDigit:
				if char != notDigit && certain {
					junk++
				}
			case !certain || char == notDigit:
				unsure++
			case char == g.Char:
				sure++
			default:
				sureWrong++
			}
		}
		t.Logf("%-9s sure and right %d, sure but wrong %d, unsure %d, other ink taken for a digit %d", book, sure, sureWrong, unsure, junk)
	}
}
