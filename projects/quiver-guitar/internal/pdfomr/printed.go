package pdfomr

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"sync"
)

const (
	layoutDPI = 200
	closeUp   = 2 // a bar is read from a picture this many times sharper
)

// PrintedPage is the size of a page in the pixels that PrintedBar measures in.
type PrintedPage struct {
	Width  int `json:"width"`
	Height int `json:"height"`
}

// PrintedBar is where one bar sits in the PDF.
type PrintedBar struct {
	Page int `json:"page"` // counted from 1
	Line int `json:"line"` // counted from 1 through the whole PDF, like model.Measure.Line
	Pos  int `json:"pos"`  // counted from 0 along the line
	X0   int `json:"x0"`
	Y0   int `json:"y0"`
	X1   int `json:"x1"`
	Y1   int `json:"y1"`
	// Whole is set when the barlines couldn't be found, so the box holds the whole line and how
	// many bars it has is a guess.
	Whole bool `json:"whole,omitempty"`

	// The TAB's outer lines at each end of the bar, when they could be made out.
	left, right yBand
	turned      upright // how the page was turned to stand straight
}

// musicEnds returns the columns between which the bar's numbers stand, clear of the barlines and of the
// word TAB at the start of a line.
func (b PrintedBar) musicEnds() (x0, x1 int) {
	space := int(tabSpace(b.left, b.right))
	x0, x1 = b.X0+space/3, b.X1-space/3
	if b.Pos == 0 {
		x0 += space * 2
	}
	return x0, x1
}

type PrintedMusic struct {
	Pages []PrintedPage `json:"pages"`
	Bars  []PrintedBar  `json:"bars"`
}

// FindPrintedBars locates every bar in a PDF.
func FindPrintedBars(ctx context.Context, pdfPath string) (*PrintedMusic, error) {
	type page struct {
		size    PrintedPage
		ink     inkMap
		systems []system
		turned  upright
		err     error
	}
	pages := make([]page, max(1, DetectPageCount(pdfPath)))
	var wg sync.WaitGroup
	turns := make(chan struct{}, max(1, min(4, runtime.NumCPU())))
	for i := range pages {
		wg.Go(func() {
			turns <- struct{}{}
			defer func() { <-turns }()
			img, err := renderPage(ctx, pdfPath, i+1, layoutDPI, image.Rectangle{})
			if err != nil {
				pages[i].err = err
				return
			}
			img, ink, turned := straightPage(img)
			pages[i] = page{size: PrintedPage{Width: ink.w, Height: ink.h}, ink: ink, systems: findSystems(img, ink), turned: turned}
		})
	}
	wg.Wait()

	music := &PrintedMusic{}
	line := 0
	for i, p := range pages {
		if p.err != nil {
			return nil, p.err
		}
		music.Pages = append(music.Pages, p.size)
		for _, sys := range p.systems {
			line++
			music.Bars = append(music.Bars, barsOnLine(p.ink, sys, i+1, line)...)
			for b := len(music.Bars) - 1; b >= 0 && music.Bars[b].Line == line; b-- {
				music.Bars[b].turned = p.turned
			}
		}
	}
	// Without any systems, each page was read as one line.
	if line == 0 {
		for i, p := range music.Pages {
			music.Bars = append(music.Bars, PrintedBar{Page: i + 1, Line: i + 1, X1: p.Width, Y1: p.Height, Whole: true, turned: pages[i].turned})
		}
	}
	music.Bars = guessWholeLines(music.Bars)
	return music, nil
}

func barsOnLine(ink inkMap, sys system, page, line int) []PrintedBar {
	box := PrintedBar{Page: page, Line: line, X1: ink.w, Y0: max(0, sys.y0-8), Y1: min(ink.h, sys.y1+8)}
	edges := withoutClefBar(ink, sys.tab, barEdges(ink, sys.tab))
	if len(edges) < 2 {
		box.Whole = true
		return []PrintedBar{box}
	}
	bands := bandsAlong(ink, sys.tab)
	bars := make([]PrintedBar, len(edges)-1)
	for i := range bars {
		bars[i] = box
		bars[i].Pos, bars[i].X0, bars[i].X1 = i, edges[i], edges[i+1]
		bars[i].left, bars[i].right = bandAt(bands, edges[i]), bandAt(bands, edges[i+1])
	}
	return bars
}

// withoutClefBar drops a second edge that a repeat sign or a rolled chord makes just after the clef,
// which leaves a narrow bar with nothing in it.
func withoutClefBar(ink inkMap, tab yBand, edges []int) []int {
	if len(edges) < 3 || edges[1]-edges[0] > ink.w*12/100 {
		return edges
	}
	left, right := tabLines(ink, tab, edges[0], edges[1])
	left, right = cmp.Or(left, right, tab), cmp.Or(right, left, tab)
	x0, x1 := PrintedBar{X0: edges[0], X1: edges[1], left: left, right: right}.musicEnds()
	for _, p := range findPieces(ink, x0, x1, left, right) {
		if float64(p.box.Dx()) > tabSpace(left, right)*0.3 { // wider than the lines of the repeat sign
			return edges
		}
	}
	return slices.Delete(slices.Clone(edges), 1, 2)
}

// guessWholeLines gives each line without barlines as many bars as its neighbours usually have.
func guessWholeLines(bars []PrintedBar) []PrintedBar {
	var counts []int
	for i, b := range bars {
		if !b.Whole && (i+1 == len(bars) || bars[i+1].Line != b.Line) {
			counts = append(counts, b.Pos+1)
		}
	}
	if len(counts) == 0 {
		return bars
	}
	slices.Sort(counts)
	usual := counts[len(counts)/2]
	out := make([]PrintedBar, 0, len(bars))
	for _, b := range bars {
		n := 1
		if b.Whole {
			n = usual
		}
		for i := range n {
			b.Pos += min(i, 1)
			out = append(out, b)
		}
	}
	return out
}

// cutOutBar writes a sharp picture of one bar to dir.
func cutOutBar(ctx context.Context, pdfPath string, bar PrintedBar, dir string) (string, error) {
	const beside = 14
	left, top := max(0, bar.X0-beside), max(0, bar.Y0)
	box := image.Rect(left*closeUp, top*closeUp, (bar.X1+beside)*closeUp, bar.Y1*closeUp)
	if box.Empty() {
		return "", errors.New("the bar is outside the page")
	}
	from := box
	if !bar.turned.level() {
		from = bar.turned.sourceBox(box, closeUp)
	}
	if from.Empty() {
		return "", errors.New("the bar is outside the page")
	}
	cut, err := renderPage(ctx, pdfPath, bar.Page, layoutDPI*closeUp, from)
	if err != nil {
		return "", err
	}
	if !bar.turned.level() {
		cut = bar.turned.draw(cut, from.Min, box, closeUp)
	}
	if bar.left != (yBand{}) {
		inPicture := func(tab yBand) yBand {
			return yBand{y0: (tab.y0 - top) * closeUp, y1: (tab.y1 - top) * closeUp}
		}
		cut = numberStrings(cut, inPicture(bar.left), inPicture(bar.right))
	}
	path := filepath.Join(dir, "bar.png")
	f, err := os.Create(path)
	if err != nil {
		return "", err
	}
	if err := png.Encode(f, cut); err != nil {
		_ = f.Close()
		return "", err
	}
	return path, f.Close()
}

// renderPage draws a page, or only the part of it inside box. It takes the picture uncompressed,
// because compressing a scan as a PNG takes seconds.
func renderPage(ctx context.Context, pdfPath string, page, dpi int, box image.Rectangle) (*image.RGBA, error) {
	bin, err := findBinary("/opt/homebrew/bin/pdftoppm", "pdftoppm")
	if err != nil {
		return nil, ErrPopplerUnavailable
	}
	n := strconv.Itoa(page)
	args := []string{"-r", strconv.Itoa(dpi), "-f", n, "-l", n}
	if !box.Empty() {
		args = append(args, "-x", strconv.Itoa(box.Min.X), "-y", strconv.Itoa(box.Min.Y), "-W", strconv.Itoa(box.Dx()), "-H", strconv.Itoa(box.Dy()))
	}
	raw, err := exec.CommandContext(ctx, bin, append(args, pdfPath)...).Output()
	if err != nil {
		return nil, fmt.Errorf("pdftoppm failed: %w", err)
	}
	return readPPM(raw)
}

func readPPM(raw []byte) (*image.RGBA, error) {
	r := bytes.NewReader(raw)
	var kind string
	var w, h, most int
	if _, err := fmt.Fscan(r, &kind, &w, &h, &most); err != nil || kind != "P6" || most != 255 || w <= 0 || h <= 0 {
		return nil, fmt.Errorf("unexpected picture from pdftoppm: %q %dx%d", kind, w, h)
	}
	pixels := raw[len(raw)-r.Len():]
	if len(pixels) < 1+w*h*3 {
		return nil, errors.New("the picture from pdftoppm is cut short")
	}
	pixels = pixels[1:] // one space ends the header
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for i := range w * h {
		copy(img.Pix[i*4:], pixels[i*3:i*3+3])
		img.Pix[i*4+3] = 255
	}
	return img, nil
}

// RenderPrintedPage returns one page as a JPEG, turned straight, in the pixels that PrintedBar measures
// in. A PNG of a scan takes seconds to compress.
func RenderPrintedPage(ctx context.Context, pdfPath string, page int) ([]byte, error) {
	img, err := renderPage(ctx, pdfPath, page, layoutDPI, image.Rectangle{})
	if err != nil {
		return nil, err
	}
	img, _, _ = straightPage(img)
	var picture bytes.Buffer
	if err := jpeg.Encode(&picture, img, &jpeg.Options{Quality: 80}); err != nil {
		return nil, err
	}
	return picture.Bytes(), nil
}
