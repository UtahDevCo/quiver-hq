package pdfomr

import "slices"

// barEdges returns the columns where bars begin and end on a line of music, left to right. It
// looks for ink that runs the full height of the TAB, which nothing but a barline does.
func barEdges(m inkMap, tab yBand) []int {
	if tab.y1 <= tab.y0 {
		return nil
	}
	space := (tab.y1 - tab.y0) / 5
	// Tilted pages give a TAB band taller than the TAB itself.
	need := tabHeight(m, tab) * 93 / 100
	top, bottom := max(0, tab.y0-space/2), min(m.h-1, tab.y1+space/2)
	var edges []int
	first, last := -1, -1
	narrowest := m.w * 6 / 100
	for x := 1; x < m.w; x++ {
		on := x < m.w-1 && longestRun(m, x, top, bottom) >= need
		if on {
			if first < 0 {
				first = x
			}
			last = x
		}
		// A double or repeat barline is one edge.
		if first >= 0 && (x == m.w-1 || x-last > space) {
			at := (first + last) / 2
			switch {
			case len(edges) == 0 && at < m.w/5:
				edges = append(edges, at) // the word TAB can stand against the line that opens the staff
			case besideNumbers(m, last, space, tab):
			case len(edges) > 0 && at-edges[len(edges)-1] < narrowest:
				// A repeat sign after the clef, or a double barline printed wide.
			default:
				edges = append(edges, at)
			}
			first = -1
		}
	}
	// A cropped scan can lose the line at either end of the staff.
	left, right := staffEnds(m, tab)
	if left >= 0 && (len(edges) == 0 || edges[0]-left > narrowest) {
		edges = slices.Insert(edges, 0, left)
	}
	if len(edges) > 0 && right-edges[len(edges)-1] > narrowest {
		edges = append(edges, right)
	}
	return edges
}

// staffEnds returns the first and last columns the TAB's six lines reach, or -1.
func staffEnds(m inkMap, tab yBand) (left, right int) {
	left, right = -1, -1
	const steady = 20
	run := 0
	for x := range m.w {
		lines, on := 0, false
		for y := tab.y0; y <= tab.y1 && y < m.h; y++ {
			dark := m.dark[y*m.w+x]
			if dark && !on {
				lines++
			}
			on = dark
		}
		if lines < 5 {
			run = 0
			continue
		}
		run++
		if run >= steady {
			if left < 0 {
				left = x - run + 1
			}
			right = x
		}
	}
	return left, right
}

// besideNumbers tells a strum arrow, which stands right against the chord it plays, from a barline.
func besideNumbers(m inkMap, x, space int, tab yBand) bool {
	from, to := min(m.w, x+4), min(m.w, x+4+space*3/5)
	if from == to {
		return false
	}
	// A staff line crosses the whole gap. Rows with less ink than that belong to numbers.
	broken := 0
	for y := tab.y0; y <= tab.y1 && y < m.h; y++ {
		if n := m.count(y, from, to); n > 0 && n*10 < (to-from)*9 {
			broken++
		}
	}
	return broken*100 > (tab.y1-tab.y0)*45
}

func tabHeight(m inkMap, tab yBand) int {
	var heights []int
	width := m.w * 6 / 100
	for at := 8; at <= 86; at += 6 {
		for _, g := range evenGroups(lineRows(m, m.w*at/100, width), 6, m.h) {
			if g.y0 >= tab.y0 && g.y1 <= tab.y1 {
				heights = append(heights, g.y1-g.y0)
			}
		}
	}
	if len(heights) == 0 {
		return tab.y1 - tab.y0
	}
	slices.Sort(heights)
	return heights[len(heights)/2]
}

// longestRun allows for a barline that leans across neighbouring columns.
func longestRun(m inkMap, x, y0, y1 int) int {
	best, run := 0, 0
	for y := y0; y <= y1; y++ {
		if m.dark[y*m.w+x-1] || m.dark[y*m.w+x] || m.dark[y*m.w+x+1] {
			run++
			best = max(best, run)
		} else {
			run = 0
		}
	}
	return best
}
