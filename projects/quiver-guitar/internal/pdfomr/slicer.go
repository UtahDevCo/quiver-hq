package pdfomr

import (
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

var (
	// ErrPopplerUnavailable is returned when pdftoppm is not installed on the host.
	ErrPopplerUnavailable = errors.New("pdftoppm is not available on this host")

	pdfinfoPagesRe = regexp.MustCompile(`(?m)^Pages:\s+(\d+)`)
	pdfPageObjRe   = regexp.MustCompile(`/Type\s*/Page\b`)
)

func findBinary(preferred, name string) (string, error) {
	if preferred != "" {
		if info, err := os.Stat(preferred); err == nil && !info.IsDir() {
			return preferred, nil
		}
	}
	return exec.LookPath(name)
}

// DetectPageCount returns the page count of a PDF using pdfinfo if available,
// falling back to a lightweight PDF byte scan or 1 if unreadable.
func DetectPageCount(pdfPath string) int {
	if pdfPath == "" {
		return 1
	}
	if bin, err := findBinary("/opt/homebrew/bin/pdfinfo", "pdfinfo"); err == nil {
		out, err := exec.Command(bin, pdfPath).Output()
		if err == nil {
			if m := pdfinfoPagesRe.FindSubmatch(out); len(m) == 2 {
				if n, err := strconv.Atoi(string(m[1])); err == nil && n > 0 {
					return n
				}
			}
		}
	}

	// Lightweight fallback: scan raw PDF bytes for /Type /Page objects (excluding /Pages).
	// It reads the whole file into memory, so a big damaged one is left at 1.
	if info, err := os.Stat(pdfPath); err != nil || info.Size() > 64<<20 {
		return 1
	}
	data, err := os.ReadFile(pdfPath)
	if err == nil && len(data) > 0 {
		matches := pdfPageObjRe.FindAllIndex(data, -1)
		count := 0
		for _, loc := range matches {
			end := loc[1]
			if end < len(data) && data[end] == 's' {
				continue // skip /Pages
			}
			count++
		}
		if count > 0 {
			return count
		}
	}
	return 1
}

// SplitPDFPages extracts pages [startPage..endPage] (1-indexed, inclusive) from srcPDF
// into a clean, focused PDF at destPDF using pdfseparate + pdfunite.
func SplitPDFPages(srcPDF string, startPage, endPage int, destPDF string) error {
	if strings.TrimSpace(srcPDF) == "" {
		return errors.New("srcPDF is required")
	}
	if strings.TrimSpace(destPDF) == "" {
		return errors.New("destPDF is required")
	}
	if startPage < 1 {
		startPage = 1
	}
	if endPage < startPage {
		endPage = startPage
	}

	sepBin, err := findBinary("/opt/homebrew/bin/pdfseparate", "pdfseparate")
	if err != nil {
		return fmt.Errorf("pdfseparate is not available on this host: %w", err)
	}

	tmpDir, err := os.MkdirTemp("", "quiver-pdfsplit-*")
	if err != nil {
		return fmt.Errorf("create split temp dir: %w", err)
	}
	defer os.RemoveAll(tmpDir)

	pattern := filepath.Join(tmpDir, "page-%04d.pdf")
	sepCmd := exec.Command(sepBin,
		"-f", strconv.Itoa(startPage),
		"-l", strconv.Itoa(endPage),
		srcPDF,
		pattern,
	)
	if out, err := sepCmd.CombinedOutput(); err != nil {
		return fmt.Errorf("pdfseparate failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}

	pages, err := filepath.Glob(filepath.Join(tmpDir, "page-*.pdf"))
	if err != nil {
		return fmt.Errorf("glob separated pages: %w", err)
	}
	sort.Strings(pages)
	if len(pages) == 0 {
		return errors.New("pdfseparate produced no page files")
	}

	destDir := filepath.Dir(destPDF)
	if err := os.MkdirAll(destDir, 0o755); err != nil {
		return fmt.Errorf("create dest dir: %w", err)
	}

	tmpDestFile, err := os.CreateTemp(destDir, ".split-*.pdf")
	if err != nil {
		return fmt.Errorf("create temp dest file: %w", err)
	}
	tmpDestPath := tmpDestFile.Name()
	_ = tmpDestFile.Close()
	defer func() {
		_ = os.Remove(tmpDestPath)
	}()

	if len(pages) == 1 {
		if err := copyFile(pages[0], tmpDestPath); err != nil {
			return fmt.Errorf("copy single page pdf: %w", err)
		}
	} else {
		uniteBin, err := findBinary("/opt/homebrew/bin/pdfunite", "pdfunite")
		if err != nil {
			return fmt.Errorf("pdfunite is not available on this host: %w", err)
		}
		args := append(append([]string{}, pages...), tmpDestPath)
		uniteCmd := exec.Command(uniteBin, args...)
		if out, err := uniteCmd.CombinedOutput(); err != nil {
			return fmt.Errorf("pdfunite failed: %w (%s)", err, strings.TrimSpace(string(out)))
		}
	}

	stat, err := os.Stat(tmpDestPath)
	if err != nil {
		return fmt.Errorf("stat split pdf: %w", err)
	}
	if stat.Size() == 0 {
		return errors.New("split pdf is empty")
	}

	if err := os.Rename(tmpDestPath, destPDF); err != nil {
		return fmt.Errorf("finalize split pdf: %w", err)
	}

	finalStat, err := os.Stat(destPDF)
	if err != nil || finalStat.Size() == 0 {
		return errors.New("destination split pdf is missing or empty")
	}
	return nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}

// RenderPagesToPNG renders pages [startPage..endPage] (1-indexed, inclusive) of pdfPath
// into PNGs inside outDir using pdftoppm at 130 DPI.
func RenderPagesToPNG(pdfPath string, startPage, endPage int, outDir string) ([]string, error) {
	return RenderPagesToPNGAtDPI(pdfPath, startPage, endPage, 130, outDir)
}

// RenderPagesToPNGAtDPI renders pages [startPage..endPage] (1-indexed, inclusive) of pdfPath
// into PNGs inside outDir using pdftoppm at the requested DPI (e.g. 200 for high-res TAB OMR).
func RenderPagesToPNGAtDPI(pdfPath string, startPage, endPage, dpi int, outDir string) ([]string, error) {
	bin, err := findBinary("/opt/homebrew/bin/pdftoppm", "pdftoppm")
	if err != nil {
		return nil, ErrPopplerUnavailable
	}
	if dpi < 72 {
		dpi = 130
	}
	if startPage < 1 {
		startPage = 1
	}
	if endPage < startPage {
		endPage = startPage
	}
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return nil, fmt.Errorf("create render outDir: %w", err)
	}

	prefix := filepath.Join(outDir, "page")
	cmd := exec.Command(bin,
		"-png",
		"-r", strconv.Itoa(dpi),
		"-f", strconv.Itoa(startPage),
		"-l", strconv.Itoa(endPage),
		pdfPath,
		prefix,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		return nil, fmt.Errorf("pdftoppm failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}

	matches, err := filepath.Glob(prefix + "-*.png")
	if err != nil {
		return nil, err
	}
	sort.Strings(matches)
	if len(matches) == 0 {
		return nil, errors.New("pdftoppm produced no PNG files")
	}
	return matches, nil
}

type yBand struct {
	y0 int
	y1 int // exclusive
}

// SlicePageIntoSystemStrips writes each system on a page (a staff with the TAB beneath it) to
// outDir as <prefix>_sys_NN.png, with 8px of padding. Pages without TAB split at blank gaps,
// and a page without any staff gives no strips.
func SlicePageIntoSystemStrips(pngPath string, outDir string, prefix string) ([]string, error) {
	strips, err := slicePage(pngPath, outDir, prefix, false)
	if err != nil {
		return nil, err
	}
	paths := []string{}
	for _, s := range strips {
		if !s.lost {
			paths = append(paths, s.path)
		}
	}
	return paths, nil
}

type strip struct {
	path     string // empty when lost
	numbered bool
	bars     []PrintedBar
	printed  [][]column // the notes on its TAB, bar by bar, when they could be read
	system
}

func findSystems(img image.Image, ink inkMap) []system {
	systems, hasStaff := tabSystems(ink)
	if systems == nil && hasStaff {
		for _, band := range inkBands(img) {
			systems = append(systems, system{yBand: band})
		}
	}
	return withLostMusic(ink, systems)
}

// slicePage saves a picture of each line of music on a page, with its strings numbered if asked.
func slicePage(pngPath, outDir, prefix string, number bool) ([]strip, error) {
	f, err := os.Open(pngPath)
	if err != nil {
		return nil, fmt.Errorf("open png: %w", err)
	}
	defer f.Close()

	img, err := png.Decode(f)
	if err != nil {
		return nil, fmt.Errorf("decode png: %w", err)
	}

	bounds := img.Bounds()
	w := bounds.Dx()
	h := bounds.Dy()
	if w <= 0 || h <= 0 {
		return nil, errors.New("empty image")
	}

	page, ok := img.(*image.RGBA)
	if !ok {
		page = image.NewRGBA(image.Rect(0, 0, w, h))
		draw.Draw(page, page.Bounds(), img, bounds.Min, draw.Src)
	}
	page, ink, turned := straightPage(page)
	bounds, w, h = page.Bounds(), ink.w, ink.h
	systems := findSystems(page, ink)
	if len(systems) == 0 {
		return nil, nil
	}

	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return nil, fmt.Errorf("create strips outDir: %w", err)
	}
	if prefix == "" {
		prefix = "strip"
	}

	const padY = 8
	var strips []strip
	for idx, sys := range systems {
		if sys.lost {
			strips = append(strips, strip{system: sys})
			continue
		}
		top := sys.y0 - padY
		if top < 0 {
			top = 0
		}
		bottom := sys.y1 + padY
		if bottom > h {
			bottom = h
		}
		cropH := bottom - top
		dst := image.NewRGBA(image.Rect(0, 0, w, cropH))
		srcRect := image.Rect(bounds.Min.X, bounds.Min.Y+top, bounds.Max.X, bounds.Min.Y+bottom)
		draw.Draw(dst, dst.Bounds(), page, srcRect.Min, draw.Src)

		numbered := false
		var bars []PrintedBar
		var printed [][]column
		if number && !sys.noTab {
			dst, numbered = numberLine(dst, ink, sys.tab, top)
			bars = barsOnLine(ink, sys, 0, 0)
			for i := range bars {
				bars[i].turned = turned
			}
			printed = readLine(page, ink, bars)
		}

		outPath := filepath.Join(outDir, fmt.Sprintf("%s_sys_%02d.png", prefix, idx+1))
		outFile, err := os.Create(outPath)
		if err != nil {
			return nil, fmt.Errorf("create strip png: %w", err)
		}
		if err := png.Encode(outFile, dst); err != nil {
			_ = outFile.Close()
			return nil, fmt.Errorf("encode strip png: %w", err)
		}
		if err := outFile.Close(); err != nil {
			return nil, err
		}
		strips = append(strips, strip{path: outPath, numbered: numbered, bars: bars, printed: printed, system: sys})
	}

	return strips, nil
}

// inkBands splits a page at its wide blank gaps, for music without TAB.
func inkBands(img image.Image) []yBand {
	bounds := img.Bounds()
	w, h := bounds.Dx(), bounds.Dy()

	// Scan horizontal margins [5.5%..94.5%] to avoid spiral binding holes and dark scan borders
	// on both odd and even scanned songbook pages while keeping outer staff connector bars inside.
	xStart := bounds.Min.X + int(float64(w)*0.055)
	xEnd := bounds.Max.X - int(float64(w)*0.055)
	if xEnd <= xStart {
		xStart = bounds.Min.X
		xEnd = bounds.Max.X
	}
	scanWidth := xEnd - xStart

	// Minimum dark pixels in a row to count as ink (0.15% of scan width, at least 2px)
	// so thin vertical system connector bars between treble staff and TAB keep them unified.
	minDarkPixels := int(math.Round(float64(scanWidth) * 0.0015))
	if minDarkPixels < 2 {
		minDarkPixels = 2
	}

	rowHasInk := make([]bool, h)
	for y := 0; y < h; y++ {
		dark := 0
		py := bounds.Min.Y + y
		for x := xStart; x < xEnd; x++ {
			r, g, b, a := img.At(x, py).RGBA()
			if a < 0x4000 {
				continue
			}
			// Convert 16-bit RGBA to 8-bit grayscale luminance.
			lum := (0.299*float64(r>>8) + 0.587*float64(g>>8) + 0.114*float64(b>>8))
			if lum < 210.0 {
				dark++
				if dark >= minDarkPixels {
					rowHasInk[y] = true
					break
				}
			}
		}
	}

	// Collect contiguous ink runs.
	var rawBands []yBand
	inBand := false
	bandStart := 0
	for y := 0; y < h; y++ {
		if rowHasInk[y] && !inBand {
			inBand = true
			bandStart = y
		} else if !rowHasInk[y] && inBand {
			inBand = false
			rawBands = append(rawBands, yBand{y0: bandStart, y1: y})
		}
	}
	if inBand {
		rawBands = append(rawBands, yBand{y0: bandStart, y1: h})
	}
	if len(rawBands) == 0 {
		return nil
	}

	// Merge ink bands separated by whitespace gaps < 2.5% of image height.
	// Gaps >= 2.5% split distinct music systems.
	minGap := int(math.Round(0.025 * float64(h)))
	if minGap < 6 {
		minGap = 6
	}
	merged := []yBand{rawBands[0]}
	for _, b := range rawBands[1:] {
		last := &merged[len(merged)-1]
		if b.y0-last.y1 < minGap {
			last.y1 = b.y1
		} else {
			merged = append(merged, b)
		}
	}

	// Ignore tiny header/footer bands (< 4% of image height).
	minHeight := int(math.Round(0.04 * float64(h)))
	if minHeight < 12 {
		minHeight = 12
	}
	var systems []yBand
	for _, b := range merged {
		if b.y1-b.y0 >= minHeight {
			systems = append(systems, b)
		}
	}
	return systems
}

// GenerateSyntheticStripPNG draws a crisp, deterministic 5-line treble staff + 6-line TAB
// reference strip PNG so tests and offline demo mode work without external PDFs.
func GenerateSyntheticStripPNG(outPath string, title string, barStart, barEnd int) error {
	if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil {
		return fmt.Errorf("create synthetic strip dir: %w", err)
	}

	const (
		width  = 1200
		height = 260
	)
	img := image.NewRGBA(image.Rect(0, 0, width, height))

	paper := color.RGBA{R: 252, G: 251, B: 248, A: 255}
	ink := color.RGBA{R: 28, G: 32, B: 38, A: 255}
	staffInk := color.RGBA{R: 72, G: 78, B: 88, A: 255}
	accent := color.RGBA{R: 56, G: 98, B: 168, A: 255}
	border := color.RGBA{R: 222, G: 218, B: 210, A: 255}

	// Fill paper background
	draw.Draw(img, img.Bounds(), &image.Uniform{paper}, image.Point{}, draw.Src)

	// Subtle outer border
	drawHLine(img, 0, width-1, 0, border)
	drawHLine(img, 0, width-1, height-1, border)
	drawVLine(img, 0, 0, height-1, border)
	drawVLine(img, width-1, 0, height-1, border)

	// Header label: title + bar range
	header := fmt.Sprintf("%s  |  BARS %d-%d", strings.ToUpper(strings.TrimSpace(title)), barStart+1, barEnd+1)
	if strings.TrimSpace(title) == "" {
		header = fmt.Sprintf("REFERENCE STRIP  |  BARS %d-%d", barStart+1, barEnd+1)
	}
	drawBitmapText(img, 36, 14, header, ink, 2)

	leftX := 36
	rightX := width - 36

	// 5-line treble staff: y = 52..100 (spacing 12)
	trebleTop := 52
	trebleSpacing := 12
	for i := 0; i < 5; i++ {
		y := trebleTop + i*trebleSpacing
		drawHLine(img, leftX, rightX, y, staffInk)
	}
	trebleBottom := trebleTop + 4*trebleSpacing

	// 6-line TAB staff: y = 144..214 (spacing 14)
	tabTop := 144
	tabSpacing := 14
	for i := 0; i < 6; i++ {
		y := tabTop + i*tabSpacing
		drawHLine(img, leftX, rightX, y, staffInk)
	}
	tabBottom := tabTop + 5*tabSpacing

	// Left system connector brace
	for dx := 0; dx < 3; dx++ {
		drawVLine(img, leftX+dx, trebleTop, tabBottom, ink)
	}
	// Right double barline
	drawVLine(img, rightX-4, trebleTop, trebleBottom, ink)
	drawVLine(img, rightX, trebleTop, trebleBottom, ink)
	drawVLine(img, rightX-4, tabTop, tabBottom, ink)
	drawVLine(img, rightX, tabTop, tabBottom, ink)

	// Draw "G" clef indicator on treble staff and "TAB" stacked on tab staff
	drawBitmapText(img, leftX+10, trebleTop+16, "G", accent, 2)
	drawBitmapText(img, leftX+10, tabTop+6, "T", ink, 2)
	drawBitmapText(img, leftX+10, tabTop+26, "A", ink, 2)
	drawBitmapText(img, leftX+10, tabTop+46, "B", ink, 2)

	numBars := barEnd - barStart + 1
	if numBars < 1 {
		numBars = 4
	}
	contentLeft := leftX + 44
	barWidth := (rightX - contentLeft) / numBars

	// Draw measure barlines, bar numbers, noteheads + stems, and TAB fret numerals
	fretPattern := []string{"0", "2", "4", "2"}
	for b := 0; b < numBars; b++ {
		bx := contentLeft + b*barWidth
		if b > 0 {
			drawVLine(img, bx, trebleTop, trebleBottom, ink)
			drawVLine(img, bx, tabTop, tabBottom, ink)
		}
		// Bar number above treble staff
		drawBitmapText(img, bx+6, trebleTop-14, strconv.Itoa(barStart+b+1), staffInk, 1)

		// 4 beats per measure
		beatStep := barWidth / 4
		for beat := 0; beat < 4; beat++ {
			nx := bx + 20 + beat*beatStep
			if nx+16 >= rightX {
				continue
			}
			// Treble notehead + stem
			staffLine := (b + beat) % 5
			ny := trebleTop + staffLine*trebleSpacing
			drawFilledRect(img, nx-5, ny-4, 11, 8, ink)
			drawVLine(img, nx+5, ny-28, ny, ink)

			// TAB fret numeral on corresponding string
			strIdx := (beat + b) % 6
			ty := tabTop + strIdx*tabSpacing - 5
			// Clear tiny paper box behind fret number
			drawFilledRect(img, nx-6, ty-2, 16, 14, paper)
			fretStr := fretPattern[(b+beat)%len(fretPattern)]
			drawBitmapText(img, nx-3, ty, fretStr, ink, 1)
		}
	}

	outFile, err := os.Create(outPath)
	if err != nil {
		return fmt.Errorf("create synthetic png: %w", err)
	}
	defer outFile.Close()

	return png.Encode(outFile, img)
}

func drawHLine(img *image.RGBA, x0, x1, y int, c color.RGBA) {
	b := img.Bounds()
	if y < b.Min.Y || y >= b.Max.Y {
		return
	}
	if x0 < b.Min.X {
		x0 = b.Min.X
	}
	if x1 >= b.Max.X {
		x1 = b.Max.X - 1
	}
	for x := x0; x <= x1; x++ {
		img.SetRGBA(x, y, c)
	}
}

func drawVLine(img *image.RGBA, x, y0, y1 int, c color.RGBA) {
	b := img.Bounds()
	if x < b.Min.X || x >= b.Max.X {
		return
	}
	if y0 < b.Min.Y {
		y0 = b.Min.Y
	}
	if y1 >= b.Max.Y {
		y1 = b.Max.Y - 1
	}
	for y := y0; y <= y1; y++ {
		img.SetRGBA(x, y, c)
	}
}

func drawFilledRect(img *image.RGBA, x, y, w, h int, c color.RGBA) {
	r := image.Rect(x, y, x+w, y+h).Intersect(img.Bounds())
	draw.Draw(img, r, &image.Uniform{c}, image.Point{}, draw.Src)
}

// Minimal 5x7 bitmap font for uppercase letters, digits, and punctuation.
var bitmapGlyphs = map[rune][7]uint8{
	'0': {0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E},
	'1': {0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E},
	'2': {0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F},
	'3': {0x1E, 0x01, 0x01, 0x0E, 0x01, 0x01, 0x1E},
	'4': {0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02},
	'5': {0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E},
	'6': {0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E},
	'7': {0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08},
	'8': {0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E},
	'9': {0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C},
	'A': {0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11},
	'B': {0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E},
	'C': {0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E},
	'D': {0x1C, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1C},
	'E': {0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F},
	'F': {0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10},
	'G': {0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F},
	'H': {0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11},
	'I': {0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E},
	'J': {0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0C},
	'K': {0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11},
	'L': {0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F},
	'M': {0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11},
	'N': {0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11},
	'O': {0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E},
	'P': {0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10},
	'Q': {0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D},
	'R': {0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11},
	'S': {0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E},
	'T': {0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04},
	'U': {0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E},
	'V': {0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04},
	'W': {0x11, 0x11, 0x11, 0x15, 0x15, 0x1B, 0x11},
	'X': {0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11},
	'Y': {0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04},
	'Z': {0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F},
	'-': {0x00, 0x00, 0x00, 0x1F, 0x00, 0x00, 0x00},
	'|': {0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04},
	' ': {0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00},
}

func drawBitmapText(img *image.RGBA, x, y int, text string, c color.RGBA, scale int) {
	if scale < 1 {
		scale = 1
	}
	cursorX := x
	for _, ch := range strings.ToUpper(text) {
		glyph, ok := bitmapGlyphs[ch]
		if !ok {
			glyph = bitmapGlyphs[' ']
		}
		for row := 0; row < 7; row++ {
			bits := glyph[row]
			for col := 0; col < 5; col++ {
				if (bits & (1 << (4 - col))) != 0 {
					drawFilledRect(img, cursorX+col*scale, y+row*scale, scale, scale, c)
				}
			}
		}
		cursorX += 6 * scale
	}
}
