package pdfomr

import (
	"image"
	"slices"
)

// inkMap marks the dark pixels of a page.
type inkMap struct {
	w, h int
	dark []bool
}

func newInkMap(img image.Image) inkMap {
	b := img.Bounds()
	m := inkMap{w: b.Dx(), h: b.Dy(), dark: make([]bool, b.Dx()*b.Dy())}
	for y := range m.h {
		for x := range m.w {
			r, g, bl, a := img.At(b.Min.X+x, b.Min.Y+y).RGBA()
			lum := 0.299*float64(r>>8) + 0.587*float64(g>>8) + 0.114*float64(bl>>8)
			m.dark[y*m.w+x] = a >= 0x4000 && lum < 210
		}
	}
	return m
}

func (m inkMap) count(y, x0, x1 int) int {
	n := 0
	for _, d := range m.dark[y*m.w+x0 : y*m.w+x1] {
		if d {
			n++
		}
	}
	return n
}

type system struct {
	yBand
	tab   yBand // the rows of its TAB, when it was found
	noTab bool  // a staff whose TAB wasn't found, so it may be cut off or smeared
	lost  bool  // a block of solid scan damage big enough to hide music
}

// tabSystems splits a page into one band per TAB staff, each holding the staff, chords and
// lyrics above it. Without TAB, hasStaff says whether the page holds any music at all.
func tabSystems(m inkMap) (bands []system, hasStaff bool) {
	// A beam or bracket can pass for a sixth line, so the reading more windows share wins.
	tabs, staves := findStaves(m, 6), findStaves(m, 5)
	tabs = slices.DeleteFunc(tabs, func(t staff) bool {
		return slices.ContainsFunc(staves, func(s staff) bool {
			return s.y0 < t.y1 && t.y0 < s.y1 && s.votes > t.votes
		})
	})
	if len(tabs) == 0 {
		return nil, len(staves) > 0
	}
	tabs = withLoneStaves(m, tabs, staves)

	// The first row of music in each system: its notation staff, or the TAB when it has none.
	tops := make([]int, len(tabs))
	for i, tab := range tabs {
		tops[i] = tab.y0
		for _, s := range staves {
			if s.y1 < tab.y0 && (i == 0 || s.y0 > tabs[i-1].y1) {
				tops[i] = min(tops[i], s.y0)
			}
		}
	}

	tabs, tops = withSungStaves(m, tabs, tops)

	minGap := m.h / 40
	bands = make([]system, len(tabs))
	for i := range tabs {
		bands[i].noTab = tabs[i].noTab
		if !tabs[i].noTab {
			bands[i].tab = tabs[i].yBand
		}
		if i > 0 {
			cut := widestBlank(m, tabs[i-1].y1+1, tops[i])
			bands[i-1].y1, bands[i].y0 = cut, cut
		}
	}
	// A title or a copyright notice sits beyond a wide gap.
	blank := 0
	for y := tops[0] - 1; y >= 0 && blank < minGap; y-- {
		blank = nextBlank(m, y, blank)
		bands[0].y0 = y + blank
	}
	last := len(bands) - 1
	blank = 0
	for y := tabs[last].y1 + 1; y < m.h && blank < minGap; y++ {
		blank = nextBlank(m, y, blank)
		bands[last].y1 = y + 1 - blank
	}
	for i := range bands {
		for bands[i].y0 < bands[i].y1 && isBlank(m, bands[i].y0) {
			bands[i].y0++
		}
		for bands[i].y1 > bands[i].y0 && isBlank(m, bands[i].y1-1) {
			bands[i].y1--
		}
	}
	return bands, true
}

// withLoneStaves adds a stand-in for each notation staff whose TAB wasn't found, so that its
// music still gets a strip.
func withLoneStaves(m inkMap, tabs, staves []staff) []staff {
	all := slices.Clone(tabs)
	for i, s := range staves {
		next := m.h
		if i+1 < len(staves) {
			next = staves[i+1].y0
		}
		paired := slices.ContainsFunc(tabs, func(t staff) bool { return t.y1 > s.y0 && t.y0 < next })
		if !paired && s.votes >= 5 {
			all = append(all, staff{yBand{y0: s.y0, y1: min(s.y1+m.h/9, next-m.h/40)}, s.votes, true})
		}
	}
	slices.SortFunc(all, func(a, b staff) int { return a.y0 - b.y0 })
	return all
}

// withSungStaves joins a singer's staff to the guitar's staff beneath it. A line down the left edge
// ties the two together, where a staff that lost its TAB to damage stands alone.
func withSungStaves(m inkMap, tabs []staff, tops []int) ([]staff, []int) {
	var keep []staff
	var keepTops []int
	joined := -1
	for i, t := range tabs {
		if t.noTab && i+1 < len(tabs) && !tabs[i+1].noTab && tiedAtLeft(m, t.y0, tops[i+1]) {
			if joined < 0 {
				joined = t.y0
			}
			continue
		}
		top := tops[i]
		if joined >= 0 {
			top, joined = joined, -1
		}
		keep, keepTops = append(keep, t), append(keepTops, top)
	}
	return keep, keepTops
}

func tiedAtLeft(m inkMap, y0, y1 int) bool {
	if y1 <= y0 {
		return false
	}
	for x := 1; x < m.w/5; x++ {
		if longestRun(m, x, y0, y1)*100 >= (y1-y0)*97 {
			return true
		}
	}
	return false
}

func nextBlank(m inkMap, y, blank int) int {
	if isBlank(m, y) {
		return blank + 1
	}
	return 0
}

func isBlank(m inkMap, y int) bool {
	margin := m.w * 55 / 1000
	return m.count(y, margin, m.w-margin) < max(2, m.w*13/10000)
}

// widestBlank returns the middle of the tallest blank run between two rows, or the row with
// the least ink when there is none.
func widestBlank(m inkMap, y0, y1 int) int {
	margin := m.w * 55 / 1000
	best, bestLen, run := (y0+y1)/2, 0, 0
	least := m.w
	for y := y0; y < y1; y++ {
		if isBlank(m, y) {
			run++
			if run > bestLen {
				best, bestLen = y-run/2, run
			}
			continue
		}
		run = 0
		if ink := m.count(y, margin, m.w-margin); bestLen == 0 && ink < least {
			best, least = y, ink
		}
	}
	return best
}

type staff struct {
	yBand
	votes int
	noTab bool
}

// findStaves finds groups of exactly size evenly spaced horizontal lines. It looks through
// narrow windows, because a line on a tilted scan crosses several rows over the full width,
// and takes a group that at least two windows agree on.
func findStaves(m inkMap, size int) []staff {
	var seen []yBand
	width := m.w * 6 / 100
	for at := 8; at <= 86; at += 6 {
		seen = append(seen, evenGroups(lineRows(m, m.w*at/100, width), size, m.h)...)
	}
	slices.SortFunc(seen, func(a, b yBand) int { return a.y0 - b.y0 })

	var staves []staff
	for i := 0; i < len(seen); {
		group := seen[i]
		j := i + 1
		for j < len(seen) && seen[j].y0 < group.y1 {
			group.y1 = max(group.y1, seen[j].y1)
			j++
		}
		if j-i >= 2 {
			staves = append(staves, staff{yBand: group, votes: j - i})
		}
		i = j
	}
	return staves
}

// lineRows returns the middle row of each thin line that crosses most of the window.
func lineRows(m inkMap, x, width int) []int {
	var rows []int
	thickest := max(3, m.h/300)
	start := -1
	for y := 0; y <= m.h; y++ {
		on := y < m.h && m.count(y, x, x+width)*10 >= width*6
		switch {
		case on && start < 0:
			start = y
		case !on && start >= 0:
			if y-start <= thickest {
				rows = append(rows, (start+y-1)/2)
			}
			start = -1
		}
	}
	return rows
}

func evenGroups(rows []int, size, pageHeight int) []yBand {
	var groups []yBand
	for i := 0; i < len(rows); {
		j := i + 1
		for j < len(rows) {
			gap := rows[j] - rows[j-1]
			if gap < pageHeight/250 || gap > pageHeight/60 || j-i > 1 && absInt(gap-(rows[i+1]-rows[i])) > 3 {
				break
			}
			j++
		}
		if j-i == size {
			groups = append(groups, yBand{y0: rows[i], y1: rows[j-1]})
		}
		if j-i > 1 {
			j--
		}
		i = max(j, i+1)
	}
	return groups
}

// withLostMusic adds a stand-in for each solid block of scan damage as tall as a system. On a
// page with no systems left, the damage has to cover half of it.
func withLostMusic(m inkMap, systems []system) []system {
	tall := m.h / 2
	if len(systems) > 0 {
		heights := make([]int, len(systems))
		for i, s := range systems {
			heights[i] = s.y1 - s.y0
		}
		slices.Sort(heights)
		tall = heights[len(heights)/2]
	}
	all := slices.Clone(systems)
	start := -1
	for y := 0; y <= m.h; y++ {
		solid := y < m.h && m.count(y, 0, m.w)*100 >= m.w*98
		if solid && start < 0 {
			start = y
		}
		if !solid && start >= 0 {
			if y-start >= tall {
				all = append(all, system{yBand: yBand{y0: start, y1: y}, lost: true})
			}
			start = -1
		}
	}
	slices.SortStableFunc(all, func(a, b system) int { return a.y0 - b.y0 })
	return all
}
