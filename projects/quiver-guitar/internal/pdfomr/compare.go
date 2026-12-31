package pdfomr

import (
	"cmp"
	"fmt"
	"image"
	"slices"
	"strconv"
	"strings"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

// chordNote is one note of a column. Its fret is empty when only the string is known.
type chordNote struct {
	str      int
	fret     string
	optional bool // tied or a grace note, which a reading may leave out
}

type column []chordNote

// readLine reads the numbers on a line of TAB, or returns nil when it can't be trusted.
func readLine(page *image.RGBA, ink inkMap, sys system) [][]column {
	bars := barsOnLine(ink, sys, 0, 0)
	printed := make([][]column, len(bars))
	all, unsure := 0, 0
	for i, b := range bars {
		if b.Whole || b.left == (yBand{}) {
			return nil
		}
		x0, x1 := b.musicEnds()
		numbers := readNumbers(page, ink, x0, x1, b.left, b.right)
		all += len(numbers)
		for _, n := range numbers {
			if n.unsure {
				unsure++
			}
		}
		printed[i] = printedColumns(numbers, tabSpace(b.left, b.right))
	}
	// On a scan this poor some numbers will have been missed altogether, and the AI does better alone.
	if all == 0 || unsure*4 > all {
		return nil
	}
	return printed
}

// describeNotes tells an AI which notes are printed, which leaves it the rhythm and the words.
func describeNotes(printed [][]column) string {
	var out strings.Builder
	out.WriteString(notesOnThePage)
	for i, bar := range printed {
		fmt.Fprintf(&out, "Bar %d:", i+1)
		for j, c := range bar {
			if j > 0 {
				out.WriteString(" |")
			}
			for _, n := range c {
				note := fmt.Sprintf("%d/%s", n.str, cmp.Or(n.fret, "?"))
				if n.optional {
					note = "(" + note + ")"
				}
				out.WriteString(" " + note)
			}
		}
		if len(bar) == 0 {
			out.WriteString(" no numbers")
		}
		out.WriteString("\n")
	}
	return out.String()
}

const notesOnThePage = `
These notes were measured from this picture's TAB, bar by bar from left to right, as string/fret. "|" separates the columns, and everything in one column is played together. X is a muted note, "?" a number that couldn't be made out, and brackets mark a grace note or a tied one.
Use exactly these strings and frets in exactly this order, and give each column its own beat. Your work is what the TAB doesn't say: how long each beat lasts, rests, notes held over from before (a tied note may have no number), techniques, chords and words. If you can plainly see a number on the TAB that the list lacks, add it. A bar without numbers is a rest, or a sign to repeat what came before.
`

// printedColumns groups the numbers of a bar into the notes played together, left to right.
func printedColumns(numbers []printedNumber, space float64) []column {
	var columns []column
	at, tallest := 0, 0
	for _, n := range numbers {
		tallest = max(tallest, n.box.Dy())
	}
	for i, n := range numbers {
		fret := strings.Trim(n.text, "()")
		note := chordNote{str: n.str, fret: fret, optional: fret != n.text || n.box.Dy()*100 < tallest*82}
		if n.unsure {
			note.fret = ""
		}
		last := len(columns) - 1
		if i > 0 && float64(n.middle()-at) < space*0.6 && !columns[last].has(n.str) {
			columns[last] = append(columns[last], note)
			continue
		}
		at = n.middle()
		columns = append(columns, column{note})
	}
	for _, c := range columns {
		slices.SortFunc(c, func(a, b chordNote) int { return a.str - b.str })
	}
	return columns
}

func (c column) has(str int) bool {
	for _, n := range c {
		if n.str == str {
			return true
		}
	}
	return false
}

func readColumns(beats []model.Beat) []column {
	var columns []column
	for _, b := range beats {
		var c column
		for _, n := range b.Notes {
			note := chordNote{str: n.String, fret: strconv.Itoa(n.Fret), optional: n.Technique == "t"}
			if n.Technique == "x" {
				note.fret = "X"
			}
			c = append(c, note)
		}
		if len(c) > 0 {
			columns = append(columns, c)
		}
	}
	return columns
}

// sameNotes tells whether two readings of a bar have the same notes in the same order.
func sameNotes(a, b []column) bool {
	// reach[j] is whether the columns of a so far can be paired with the first j of b.
	reach := make([]bool, len(b)+1)
	reach[0] = true
	for j, c := range b {
		reach[j+1] = reach[j] && c.skippable()
	}
	for _, c := range a {
		next := make([]bool, len(b)+1)
		next[0] = reach[0] && c.skippable()
		for j, d := range b {
			next[j+1] = reach[j+1] && c.skippable() || next[j] && d.skippable() || reach[j] && sameChord(c, d)
		}
		reach = next
	}
	return reach[len(b)]
}

func (c column) skippable() bool {
	for _, n := range c {
		if !n.optional {
			return false
		}
	}
	return true
}

func sameChord(a, b column) bool { return a.within(b) && b.within(a) }

func (c column) within(other column) bool {
	for _, n := range c {
		found := false
		for _, o := range other {
			if n.str == o.str {
				found = n.fret == o.fret || n.fret == "" || o.fret == ""
				if !found {
					return false
				}
			}
		}
		if !found && !n.optional {
			return false
		}
	}
	return true
}
