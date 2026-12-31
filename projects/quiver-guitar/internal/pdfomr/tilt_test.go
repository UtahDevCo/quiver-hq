package pdfomr

import (
	"image"
	"math"
	"testing"
)

func TestTiltedPageIsReadLikeAStraightOne(t *testing.T) {
	straight, err := renderPage(t.Context(), sheet(t, 3, 4), 1, layoutDPI, image.Rectangle{})
	if err != nil {
		t.Fatal(err)
	}
	same, ink, turned := straightPage(straight)
	if same != straight || !turned.level() {
		t.Fatalf("a straight page was turned: %+v", turned)
	}
	want := len(barsOnLine(ink, findSystems(same, ink)[0], 1, 1))
	for _, degrees := range []float64{-3, -0.6, 0.6, 3} {
		// Turning a page by one angle and straightening it are the same operation.
		tilt := degrees * math.Pi / 180
		u := newUpright(-tilt, straight.Rect.Size())
		tilted := u.draw(straight, image.Point{}, image.Rectangle{Max: u.to}, 1)
		if got := tiltOf(newInkMap(tilted)); math.Abs(got-tilt) > 0.0006 {
			t.Errorf("tilted %v degrees, measured %.3f", degrees, got*180/math.Pi)
		}
		page, ink, _ := straightPage(tilted)
		systems := findSystems(page, ink)
		if len(systems) != 2 {
			t.Fatalf("tilted %v degrees: %d lines of music", degrees, len(systems))
		}
		if got := len(barsOnLine(ink, systems[0], 1, 1)); got != want {
			t.Errorf("tilted %v degrees: %d bars on the first line, want %d", degrees, got, want)
		}
	}
}

// A close-up is cut from its own render of the PDF, so it has to land on the same ink as the page.
func TestCloseUpMatchesTheStraightenedPage(t *testing.T) {
	size := image.Pt(300, 400)
	u := newUpright(0.03, size)
	whole := image.NewRGBA(image.Rectangle{Max: size})
	for i := range whole.Pix {
		whole.Pix[i] = uint8(i / 4 % size.X / 2)
	}
	page := u.draw(whole, image.Point{}, image.Rectangle{Max: u.to}, 1)
	box := image.Rect(80, 120, 200, 220)
	from := u.sourceBox(box, 1)
	part := image.NewRGBA(image.Rectangle{Max: from.Size()})
	for y := range from.Dy() {
		for x := range from.Dx() {
			part.SetRGBA(x, y, whole.RGBAAt(from.Min.X+x, from.Min.Y+y))
		}
	}
	cut := u.draw(part, from.Min, box, 1)
	for y := range box.Dy() {
		for x := range box.Dx() {
			if cut.RGBAAt(x, y) != page.RGBAAt(box.Min.X+x, box.Min.Y+y) {
				t.Fatalf("differs at %d,%d", x, y)
			}
		}
	}
}
