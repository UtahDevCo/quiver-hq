package pdfomr

import (
	_ "embed"
	"image"
	"math"
	"sync"
)

const (
	glyphW, glyphH = 10, 14

	notDigit = '~' // a slur's tip, an arrowhead and the like

	// How different from every known character one can look and still be trusted. Closer than this, none
	// of the digits in a book left out of the learning was misread.
	doubtful = 0.2
	furthest = 0.32 // beyond this it is taken for a mark, such as the tip of a slur
)

// Characters from printed TAB, each packed by glyph.pack. TestLearnDigits writes it.
//
//go:embed digits.bin
var packedDigits []byte

var knownDigits = sync.OnceValue(func() []glyph {
	known := make([]glyph, len(packedDigits)/packedSize)
	for i := range known {
		known[i].unpack(packedDigits[i*packedSize:])
	}
	return known
})

// glyph is a printed character shrunk to a fixed size, from 0 for paper to 255 for ink.
type glyph struct {
	Char  byte
	Shape float64 // width over height
	Ink   [glyphW * glyphH]uint8
}

func glyphAt(img *image.RGBA, box image.Rectangle) glyph {
	g := glyph{Shape: float64(box.Dx()) / float64(box.Dy())}
	dark := func(x, y int) float64 {
		p := img.PixOffset(img.Rect.Min.X+x, img.Rect.Min.Y+y)
		return 255 - (0.299*float64(img.Pix[p]) + 0.587*float64(img.Pix[p+1]) + 0.114*float64(img.Pix[p+2]))
	}
	var cells [glyphW * glyphH]float64
	most := 1.0
	for row := range glyphH {
		for col := range glyphW {
			// The average over the patch of page this cell covers.
			x0, x1 := float64(box.Min.X)+float64(col*box.Dx())/glyphW, float64(box.Min.X)+float64((col+1)*box.Dx())/glyphW
			y0, y1 := float64(box.Min.Y)+float64(row*box.Dy())/glyphH, float64(box.Min.Y)+float64((row+1)*box.Dy())/glyphH
			sum, area := 0.0, 0.0
			for y := int(y0); float64(y) < y1; y++ {
				for x := int(x0); float64(x) < x1; x++ {
					part := (math.Min(x1, float64(x+1)) - math.Max(x0, float64(x))) * (math.Min(y1, float64(y+1)) - math.Max(y0, float64(y)))
					sum += part * dark(x, y)
					area += part
				}
			}
			cells[row*glyphW+col] = sum / area
			most = math.Max(most, sum/area)
		}
	}
	for i, c := range cells {
		g.Ink[i] = uint8(c / most * 255)
	}
	return g
}

// apart is how different two characters look, from 0 for the same to about 1.
func (g *glyph) apart(o *glyph) float64 {
	sum := 0
	for i := range g.Ink {
		d := int(g.Ink[i]) - int(o.Ink[i])
		sum += d * d
	}
	shape := math.Log(g.Shape / o.Shape)
	return math.Sqrt(float64(sum)/float64(len(g.Ink)))/255 + math.Abs(shape)*0.25
}

func readGlyph(img *image.RGBA, box image.Rectangle) (char byte, apart float64) {
	if !box.In(image.Rect(0, 0, img.Rect.Dx(), img.Rect.Dy())) {
		return notDigit, 1
	}
	g := glyphAt(img, box)
	return g.nearest(knownDigits())
}

func (g *glyph) nearest(known []glyph) (char byte, apart float64) {
	char, apart = notDigit, math.Inf(1)
	for i := range known {
		if d := g.apart(&known[i]); d < apart {
			char, apart = known[i].Char, d
		}
	}
	return char, apart
}

// A packed glyph is its character, its shape in 64ths, and four bits of ink for each cell.
const packedSize = 2 + glyphW*glyphH/2

func (g *glyph) pack() []byte {
	out := []byte{g.Char, uint8(math.Max(1, math.Min(255, g.Shape*64)))}
	for i := 0; i < len(g.Ink); i += 2 {
		out = append(out, g.Ink[i]>>4<<4|g.Ink[i+1]>>4)
	}
	return out
}

func (g *glyph) unpack(raw []byte) {
	g.Char, g.Shape = raw[0], float64(raw[1])/64
	for i := range g.Ink {
		half := raw[2+i/2]
		if i%2 == 0 {
			half >>= 4
		}
		g.Ink[i] = half & 15 * 17
	}
}
