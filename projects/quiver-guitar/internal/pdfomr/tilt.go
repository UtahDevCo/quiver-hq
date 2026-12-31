package pdfomr

import (
	"image"
	"math"
	"sync"
)

const (
	mostTilt = 6 * math.Pi / 180
	// Turning a page blurs it slightly, which a smaller tilt isn't worth.
	leastTilt = 0.2 * math.Pi / 180
)

// straightPage turns a page so its staves run level. A page that is straight already comes back as it was.
func straightPage(img *image.RGBA) (*image.RGBA, inkMap, upright) {
	ink := newInkMap(img)
	tilt := tiltOf(ink)
	if math.Abs(tilt) < leastTilt {
		return img, ink, upright{}
	}
	u := newUpright(tilt, img.Rect.Size())
	img = u.draw(img, image.Point{}, image.Rectangle{Max: u.to}, 1)
	return img, newInkMap(img), u
}

// tiltOf measures how far a page leans, in radians, from the staff lines: seen along the right slope,
// their ink piles up in the fewest rows. A positive tilt means the lines fall to the right.
func tiltOf(m inkMap) float64 {
	type point struct{ x, y float64 }
	var ink []point
	total := 0
	for _, d := range m.dark {
		if d {
			total++
		}
	}
	skip, seen := max(1, total/150_000), 0
	for y := range m.h {
		for x := range m.w {
			if m.dark[y*m.w+x] {
				if seen%skip == 0 {
					ink = append(ink, point{float64(x) - float64(m.w)/2, float64(y)})
				}
				seen++
			}
		}
	}
	reach := float64(m.w) / 2 * math.Tan(mostTilt)
	// Each pass looks closer around the best slope of the one before, in finer rows.
	best, around := 0.0, mostTilt
	for _, row := range []float64{float64(m.w) / 200, float64(m.w) / 800, float64(m.w) / 1600} {
		step := row / float64(m.w)
		middle, most := best, -1.0
		for tilt := middle - around; tilt <= middle+around+step/2; tilt += step {
			rows := make([]float64, int((float64(m.h)+4*reach)/row)+2)
			slope := math.Tan(tilt)
			for _, p := range ink {
				if at := int((p.y - p.x*slope + 2*reach) / row); at >= 0 && at < len(rows) {
					rows[at]++
				}
			}
			score := 0.0
			for _, n := range rows {
				score += n * n
			}
			if score > most {
				best, most = tilt, score
			}
		}
		around = 2 * step
	}
	return best
}

// upright turns a tilted page straight. Its zero value leaves a page alone.
type upright struct {
	sin, cos float64
	from, to image.Point // the page's size before and after
}

func newUpright(tilt float64, size image.Point) upright {
	sin, cos := math.Sincos(tilt)
	w, h := float64(size.X), float64(size.Y)
	return upright{sin: sin, cos: cos, from: size, to: image.Pt(
		int(math.Ceil(w*cos+h*math.Abs(sin))), int(math.Ceil(h*cos+w*math.Abs(sin))))}
}

// source is where a point of the straight page lies on the tilted one, both drawn scale times larger.
func (u upright) source(x, y, scale float64) (float64, float64) {
	x, y = x-float64(u.to.X)*scale/2, y-float64(u.to.Y)*scale/2
	return x*u.cos - y*u.sin + float64(u.from.X)*scale/2, x*u.sin + y*u.cos + float64(u.from.Y)*scale/2
}

func (u upright) level() bool { return u.cos == 0 }

// sourceBox covers everything needed to draw box, a part of the straight page.
func (u upright) sourceBox(box image.Rectangle, scale float64) image.Rectangle {
	x0, y0, x1, y1 := math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)
	for _, p := range []image.Point{box.Min, box.Max, image.Pt(box.Min.X, box.Max.Y), image.Pt(box.Max.X, box.Min.Y)} {
		x, y := u.source(float64(p.X), float64(p.Y), scale)
		x0, y0, x1, y1 = math.Min(x0, x), math.Min(y0, y), math.Max(x1, x), math.Max(y1, y)
	}
	all := image.Rect(0, 0, int(float64(u.from.X)*scale), int(float64(u.from.Y)*scale))
	return image.Rect(int(x0)-2, int(y0)-2, int(x1)+3, int(y1)+3).Intersect(all)
}

// draw makes box, a part of the straight page, from a picture whose top left corner is at offset on
// the tilted one. It weighs 16 pixels for each new one, because weighing four blurs small digits.
func (u upright) draw(img *image.RGBA, offset image.Point, box image.Rectangle, scale float64) *image.RGBA {
	out := image.NewRGBA(image.Rect(0, 0, box.Dx(), box.Dy()))
	for i := range out.Pix {
		out.Pix[i] = 255
	}
	w, h := img.Rect.Dx(), img.Rect.Dy()
	var wg sync.WaitGroup
	const parts = 4
	for part := range parts {
		wg.Go(func() {
			for y := box.Dy() * part / parts; y < box.Dy()*(part+1)/parts; y++ {
				for x := range box.Dx() {
					sx, sy := u.source(float64(box.Min.X+x)+0.5, float64(box.Min.Y+y)+0.5, scale)
					sx, sy = sx-0.5-float64(offset.X), sy-0.5-float64(offset.Y)
					x0, y0 := int(math.Floor(sx)), int(math.Floor(sy))
					if x0 < 1 || y0 < 1 || x0+2 >= w || y0+2 >= h {
						continue
					}
					across, down := cubicWeights(sx-float64(x0)), cubicWeights(sy-float64(y0))
					var sum [3]float64
					for j, dw := range down {
						at := (y0-1+j)*img.Stride + (x0-1)*4
						for i, aw := range across {
							for c := range sum {
								sum[c] += dw * aw * float64(img.Pix[at+i*4+c])
							}
						}
					}
					to := out.PixOffset(x, y)
					for c, v := range sum {
						out.Pix[to+c] = uint8(math.Max(0, math.Min(255, v+0.5)))
					}
				}
			}
		})
	}
	wg.Wait()
	return out
}

// cubicWeights are the Catmull-Rom weights of the four pixels around a point.
func cubicWeights(f float64) [4]float64 {
	return [4]float64{
		((-0.5*f+1)*f - 0.5) * f,
		(1.5*f-2.5)*f*f + 1,
		((-1.5*f+2)*f + 0.5) * f,
		(0.5*f - 0.5) * f * f,
	}
}
