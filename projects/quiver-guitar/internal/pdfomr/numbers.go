package pdfomr

import (
	"cmp"
	"image"
	"slices"
)

// printedNumber is a fret number, or an X, read from the TAB without an AI.
type printedNumber struct {
	str    int // 1 is the top line
	text   string
	box    image.Rectangle
	unsure bool
}

func (n printedNumber) middle() int { return (n.box.Min.X + n.box.Max.X) / 2 }

// piece is an unbroken bit of ink on a TAB line: a digit, or something else.
type piece struct {
	str int
	box image.Rectangle
}

// readNumbers reads the numbers standing on the TAB's lines between two columns. left and right are
// the TAB's outer lines at either end.
func readNumbers(img *image.RGBA, m inkMap, x0, x1 int, left, right yBand) []printedNumber {
	space := tabSpace(left, right)
	var numbers []printedNumber
	for _, p := range findPieces(m, x0, x1, left, right) {
		char, apart := readGlyph(img, p.box)
		if char == notDigit || apart > furthest {
			continue
		}
		unsure := apart > doubtful
		if n := len(numbers); n > 0 && numbers[n-1].str == p.str && float64(p.box.Min.X-numbers[n-1].box.Max.X) < space*0.3 {
			last := &numbers[n-1]
			last.text += string(char)
			last.box = last.box.Union(p.box)
			last.unsure = last.unsure || unsure
			continue
		}
		numbers = append(numbers, printedNumber{str: p.str, text: string(char), box: p.box, unsure: unsure})
	}
	slices.SortStableFunc(numbers, func(a, b printedNumber) int {
		return cmp.Or(cmp.Compare(a.middle(), b.middle()), cmp.Compare(a.str, b.str))
	})
	return numbers
}

func tabSpace(left, right yBand) float64 {
	return float64(left.y1-left.y0+right.y1-right.y0) / 10
}

// findPieces returns the ink that could be a digit, string by string and left to right.
func findPieces(m inkMap, x0, x1 int, left, right yBand) []piece {
	if x1-x0 < 8 || left == (yBand{}) || right == (yBand{}) {
		return nil
	}
	space := tabSpace(left, right)
	rows := lineTracks(m, x0, x1, left, right)
	strokes, top := strumMarks(m, x0, x1, rows, space)
	var found []piece
	for s := range 6 {
		found = append(found, piecesOnString(m, x0, x1, rows[s], s+1, space, strokes, top)...)
	}
	return found
}

// lineTracks follows each TAB line across a bar, because a scan bends as well as tilts.
func lineTracks(m inkMap, x0, x1 int, left, right yBand) [6][]int {
	var rows [6][]int
	for s := range rows {
		rows[s] = make([]int, x1-x0)
	}
	at := func(s, x int) int {
		a := left.y0*5 + (left.y1-left.y0)*s
		b := right.y0*5 + (right.y1-right.y0)*s
		return (a*(x1-x) + b*(x-x0) + (x1-x0)*5/2) / (x1 - x0) / 5
	}
	const step = 24
	drift := 0
	for from := x0; from < x1; from += step {
		lo, hi := max(x0, from-step), min(x1, from+2*step)
		best, bestInk := drift, -1
		for _, d := range []int{0, -1, 1, -2, 2, -3, 3, -4, 4} {
			ink := 0
			for s := range 6 {
				if y := at(s, from+step/2) + d; y >= 0 && y < m.h {
					ink += m.count(y, lo, hi)
				}
			}
			if ink > bestInk {
				best, bestInk = d, ink
			}
		}
		drift = best
		for x := from; x < min(x1, from+step); x++ {
			for s := range 6 {
				rows[s][x-x0] = min(m.h-1, max(0, at(s, x)+drift))
			}
		}
	}
	return rows
}

func piecesOnString(m inkMap, x0, x1 int, row []int, str int, space float64, strokes []bool, top int) []piece {
	reach := int(space*0.55 + 0.5)
	thin := max(3, int(space/4))
	width, height := x1-x0, 2*reach+1
	ink := make([]bool, width*height)
	for x := range width {
		on := func(d int) bool {
			y := row[x] + d
			return y >= 0 && y < m.h && m.dark[y*m.w+x0+x]
		}
		struck := func(d int) bool {
			at := (row[x]+d-top)*width + x
			return at >= 0 && at < len(strokes) && strokes[at]
		}
		// The TAB line itself is a short run of ink through the middle row, and it is long.
		up, down := 0, 0
		for up < reach && on(-up-1) {
			up++
		}
		for down < reach && on(down+1) {
			down++
		}
		line := up+down+1 <= thin && acrossRun(m, x0+x, row[x]) >= int(space*1.3)
		for d := -reach; d <= reach; d++ {
			ink[(d+reach)*width+x] = on(d) && !struck(d) && !(line && d >= -up && d <= down)
		}
	}

	var pieces []piece
	seen := make([]bool, len(ink))
	for i := range ink {
		if !ink[i] || seen[i] {
			continue
		}
		box := image.Rect(i%width, i/width, i%width+1, i/width+1)
		stack := []int{i}
		seen[i] = true
		for len(stack) > 0 {
			at := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			x, y := at%width, at/width
			box = box.Union(image.Rect(x, y, x+1, y+1))
			// Taking the line out can leave a gap in a number.
			for dy := -3; dy <= 3; dy++ {
				for dx := -1; dx <= 1; dx++ {
					nx, ny := x+dx, y+dy
					if nx < 0 || ny < 0 || nx >= width || ny >= height {
						continue
					}
					if n := ny*width + nx; ink[n] && !seen[n] {
						seen[n] = true
						stack = append(stack, n)
					}
				}
			}
		}
		if float64(box.Dy()) < space*0.55 || float64(box.Dx()) > space*1.6 || box.Min.Y > reach || box.Max.Y <= reach {
			continue
		}
		box = box.Add(image.Pt(x0, row[(box.Min.X+box.Max.X)/2]-reach))
		for _, part := range splitTouching(m, box) {
			pieces = append(pieces, piece{str: str, box: part})
		}
	}
	slices.SortFunc(pieces, func(a, b piece) int { return cmp.Compare(a.box.Min.X, b.box.Min.X) })
	return pieces
}

// splitTouching cuts two digits printed against each other where there is least ink.
func splitTouching(m inkMap, box image.Rectangle) []image.Rectangle {
	if box.Dx()*100 <= box.Dy()*95 || box.Min.Y < 0 || box.Max.Y > m.h {
		return []image.Rectangle{box}
	}
	best, least := 0, box.Dy()+1
	for x := box.Min.X + box.Dx()*35/100; x <= box.Min.X+box.Dx()*65/100; x++ {
		n := 0
		for y := box.Min.Y; y < box.Max.Y; y++ {
			if m.dark[y*m.w+x] {
				n++
			}
		}
		if n < least {
			best, least = x, n
		}
	}
	left, right := box, box
	left.Max.X, right.Min.X = best, best
	return []image.Rectangle{left, right}
}

// acrossRun is the length of the unbroken ink through a point, along a TAB line that may lean.
func acrossRun(m inkMap, x, y int) int {
	on := func(x int) bool {
		if x < 0 || x >= m.w {
			return false
		}
		return m.dark[y*m.w+x] || y > 0 && m.dark[(y-1)*m.w+x] || y+1 < m.h && m.dark[(y+1)*m.w+x]
	}
	n := 0
	for i := x; on(i) && n < 200; i-- {
		n++
	}
	for i := x + 1; on(i) && n < 400; i++ {
		n++
	}
	return n
}

// strumMarks marks the ink of strum arrows, rolled-chord waves and barlines: thin strokes that run
// down through several TAB lines. The picture starts at column x0 and row top.
func strumMarks(m inkMap, x0, x1 int, rows [6][]int, space float64) (marked []bool, top int) {
	width := x1 - x0
	top = max(0, min(rows[0][0], rows[0][width-1])-int(space))
	bottom := min(m.h, max(rows[5][0], rows[5][width-1])+int(space))
	marked = make([]bool, width*max(0, bottom-top))
	length := make([]int, len(marked))
	head, thin := int(space*0.3), max(3, int(space/4))
	const lean = 2
	for y := top; y < bottom; y++ {
		for x := range width {
			if !m.dark[y*m.w+x0+x] {
				continue
			}
			onLine := slices.ContainsFunc(rows[:], func(row []int) bool { return absInt(y-row[x]) <= 1 })
			// Numbers stacked on neighbouring lines can touch, but they aren't thin all the way down.
			if !onLine && widthAt(m, x0+x, y) > thin {
				continue
			}
			at, longest := (y-top)*width+x, 0
			if y > top {
				for near := max(0, x-lean); near <= min(width-1, x+lean); near++ {
					longest = max(longest, length[at-width-x+near])
				}
			}
			length[at] = longest + 1
		}
	}
	for at := len(length) - 1; at >= 0; at-- {
		if float64(length[at]) < space*2.6 {
			continue
		}
		for from := at; from >= 0 && length[from] > 0; {
			x := from % width
			for near := max(0, x-head); near <= min(width-1, x+head); near++ {
				marked[from-x+near] = true
			}
			if length[from] == 1 {
				break
			}
			next := from - width
			for near := max(0, x-lean); near <= min(width-1, x+lean); near++ {
				if length[from-width-x+near] == length[from]-1 {
					next = from - width - x + near
				}
			}
			length[from] = 0
			from = next
		}
	}
	return marked, top
}

func widthAt(m inkMap, x, y int) int {
	from, to := x, x
	for from > 0 && m.dark[y*m.w+from-1] {
		from--
	}
	for to+1 < m.w && m.dark[y*m.w+to+1] {
		to++
	}
	return to - from + 1
}
