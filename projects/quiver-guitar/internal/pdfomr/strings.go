package pdfomr

import (
	"image"
	"image/color"
	"image/draw"
)

// Digits 1 to 6 on a grid three wide and five tall, one row per string.
var digits = [6][5]string{
	{".#.", "##.", ".#.", ".#.", "###"},
	{"##.", "..#", ".#.", "#..", "###"},
	{"##.", "..#", ".#.", "..#", "##."},
	{"#.#", "#.#", "###", "..#", "..#"},
	{"###", "#..", "##.", "..#", "##."},
	{".##", "#..", "###", "#.#", "###"},
}

var labelInk = color.RGBA{R: 210, A: 255}

// tabLines returns the rows of a bar's first and last TAB lines at both of its edges, since a
// scan can be tilted. ok is false when they can't be made out.
func tabLines(m inkMap, tab yBand, x0, x1 int) (left, right yBand, ok bool) {
	width := (x1 - x0) / 4
	at := func(x int) (yBand, bool) {
		for _, g := range evenGroups(lineRows(m, x, width), 6, m.h) {
			if g.y0 >= tab.y0-4 && g.y1 <= tab.y1+4 {
				return g, true
			}
		}
		return yBand{}, false
	}
	left, okLeft := at(x0 + 4)
	right, okRight := at(x1 - 4 - width)
	switch {
	case okLeft && okRight:
		return left, right, true
	case okLeft:
		return left, left, true
	}
	return right, right, okRight
}

// numberStrings adds a margin on each side of a bar with the string's number against every TAB line.
func numberStrings(bar *image.RGBA, left, right yBand) *image.RGBA {
	dot := max(2, (left.y1-left.y0)/5/8)
	margin := dot * 9
	size := bar.Bounds()
	out := image.NewRGBA(image.Rect(0, 0, size.Dx()+2*margin, size.Dy()))
	draw.Draw(out, out.Bounds(), image.White, image.Point{}, draw.Src)
	draw.Draw(out, size.Add(image.Pt(margin, 0)), bar, size.Min, draw.Src)
	label := func(x int, tab yBand) {
		for s, digit := range digits {
			middle := tab.y0 + (tab.y1-tab.y0)*s/5
			for row, cells := range digit {
				for col, cell := range cells {
					if cell == '#' {
						at := image.Pt(x+col*dot, middle+(row*2-5)*dot/2)
						draw.Draw(out, image.Rectangle{Min: at, Max: at.Add(image.Pt(dot, dot))}, image.NewUniform(labelInk), image.Point{}, draw.Src)
					}
				}
			}
		}
	}
	label(margin/3, left)
	label(size.Dx()+margin+margin/3, right)
	return out
}
