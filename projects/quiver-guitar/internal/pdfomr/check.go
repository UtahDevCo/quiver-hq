package pdfomr

import (
	"context"
	"log"
	"math"
	"os"
	"slices"
	"sync"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

// lineCheck is a line of music as it was read, with what the page itself says about it.
type lineCheck struct {
	read    []*geminiOMRMeasure
	bars    []PrintedBar // where they stand on the page
	printed [][]column   // nil when the numbers couldn't be trusted
}

// doubtfulBar is a bar that disagrees with the page, or whose lengths don't fill it.
type doubtfulBar struct {
	line, pos int
	usual     float64 // how long the song's bars are, in sixteenths
}

// findDoubtful compares each line with the page. A line with the wrong number of bars is left alone,
// because its bars can't be told apart.
func findDoubtful(lines []lineCheck) []doubtfulBar {
	usual := usualLength(lines)
	first, last := -1, -1
	for i, l := range lines {
		if len(l.read) > 0 {
			if first < 0 {
				first = i
			}
			last = i
		}
	}
	var doubtful []doubtfulBar
	for i, l := range lines {
		if len(l.read) == 0 || len(l.read) != len(l.bars) || l.bars[0].Whole {
			continue
		}
		for pos, bar := range l.read {
			// A song can start and end with part of a bar.
			partial := i == first && pos == 0 || i == last && pos == len(l.read)-1
			odd := !partial && !fills(bar, usual) && !matchesNeighbour(l.read, pos)
			if odd || !l.agrees(bar, pos) {
				doubtful = append(doubtful, doubtfulBar{line: i, pos: pos, usual: usual})
			}
		}
	}
	return doubtful
}

// agrees is true of a bar without printed numbers too: a rest, or a sign to repeat the bar before.
func (l lineCheck) agrees(bar *geminiOMRMeasure, pos int) bool {
	return pos >= len(l.printed) || len(l.printed[pos]) == 0 || sameNotes(readColumns(beatsOf(bar)), l.printed[pos])
}

// settle picks between the first reading of a doubtful bar and a second one made from a close-up.
func (l lineCheck) settle(d doubtfulBar, again *geminiOMRMeasure) {
	bar := l.read[d.pos]
	score := func(m *geminiOMRMeasure) (points int) {
		if l.agrees(m, d.pos) {
			points += 2
		}
		if fills(m, d.usual) {
			points++
		}
		return points
	}
	if again != nil && len(again.Beats) > 0 && score(again) > score(bar) {
		bar.Beats = keepWords(bar.Beats, again.Beats)
	}
	if l.agrees(bar, d.pos) || bar.Check != "" {
		return
	}
	// Two readings that say the same thing outweigh ours.
	if again == nil || !sameNotes(readColumns(beatsOf(bar)), readColumns(beatsOf(again))) {
		bar.Check = model.CheckNotes
	}
}

// keepWords carries the words and chords over from a line's reading, which sees more of them than a
// close-up of one bar does.
func keepWords(line, closeUp []geminiOMRBeat) []geminiOMRBeat {
	out := slices.Clone(closeUp)
	at := make([]float64, len(out))
	now := 0.0
	for i := range out {
		at[i] = now
		now += beatLength(out[i])
		out[i].Lyric, out[i].Chord = "", ""
	}
	now = 0
	next := 0
	for _, b := range line {
		if b.Lyric != "" || b.Chord != "" {
			best := min(next, len(out)-1)
			for i := best; i < len(out); i++ {
				if math.Abs(at[i]-now) < math.Abs(at[best]-now) {
					best = i
				}
			}
			if b.Lyric != "" && out[best].Lyric != "" {
				out[best].Lyric += " " + b.Lyric
			} else if b.Lyric != "" {
				out[best].Lyric = b.Lyric
			}
			if b.Chord != "" {
				out[best].Chord = b.Chord
			}
			next = best + 1
		}
		now += beatLength(b)
	}
	return out
}

func beatsOf(m *geminiOMRMeasure) []model.Beat {
	sections, _ := stitchAndNormalizeSections([]geminiOMRSection{{Measures: []geminiOMRMeasure{*m}}}, nil)
	return sections[0].Measures[0].Beats
}

func beatLength(b geminiOMRBeat) float64 {
	length := 16 / float64(normalizeDuration(int(b.Duration)))
	if b.Dotted {
		length *= 1.5
	}
	if b.Triplet {
		length *= 2.0 / 3
	}
	return length
}

func barLength(m *geminiOMRMeasure) float64 {
	sum := 0.0
	for _, b := range m.Beats {
		sum += beatLength(b)
	}
	return sum
}

func fills(m *geminiOMRMeasure, length float64) bool { return math.Abs(barLength(m)-length) < 0.1 }

// matchesNeighbour spots a stretch of the song in another time signature.
func matchesNeighbour(bars []*geminiOMRMeasure, pos int) bool {
	length := barLength(bars[pos])
	return pos > 0 && fills(bars[pos-1], length) || pos+1 < len(bars) && fills(bars[pos+1], length)
}

func usualLength(lines []lineCheck) float64 {
	count := map[int]int{}
	for _, l := range lines {
		for _, bar := range l.read {
			count[int(math.Round(barLength(bar)*12))]++
		}
	}
	best := 0
	for length, n := range count {
		if n > count[best] || n == count[best] && length > best {
			best = length
		}
	}
	return float64(best) / 12
}

// rereadDoubtful asks again about each doubtful bar, from a close-up, and keeps the better reading.
func rereadDoubtful(ctx context.Context, lines []lineCheck, ask func(ctx context.Context, bar PrintedBar, printed []column, usual float64) *geminiOMRMeasure) {
	doubtful := findDoubtful(lines)
	if len(doubtful) > 0 {
		log.Printf("transcription: looking again at %d bars", len(doubtful))
	}
	bars := 0
	for _, l := range lines {
		bars += len(l.read)
	}
	// With this many in doubt it is our own reading of the page that is off.
	if len(doubtful) > max(4, bars/4) {
		return
	}
	again := make([]*geminiOMRMeasure, len(doubtful))
	var wg sync.WaitGroup
	for i, d := range doubtful {
		wg.Go(func() {
			l := lines[d.line]
			var printed []column
			if d.pos < len(l.printed) {
				printed = l.printed[d.pos]
			}
			again[i] = ask(ctx, l.bars[d.pos], printed, d.usual)
		})
	}
	wg.Wait()
	for i, d := range doubtful {
		lines[d.line].settle(d, again[i])
	}
}

// readCloseUp reads one bar from a sharper picture of it. A failure only means the first reading stands.
func readCloseUp(ctx context.Context, line *queue, flex *flexTier, pdfPath, dir string, q BarQuestion, ask func(ctx context.Context, picture, instructions string, how effort) (*geminiOMRPayload, geminiBatchUsage, error)) (*geminiOMRMeasure, geminiBatchUsage) {
	dir, err := os.MkdirTemp(dir, "bar-*")
	if err != nil {
		return nil, geminiBatchUsage{}
	}
	picture, err := cutOutBar(ctx, pdfPath, q.Bar, dir)
	if err != nil {
		return nil, geminiBatchUsage{}
	}
	instructions := barInstructions(q)
	payload, used, err := askUntilRead(ctx, line, func(time.Time) {}, func() (*geminiOMRPayload, geminiBatchUsage, error) {
		return flex.ask(ctx, "low", patienceForLine, func(ctx context.Context, how effort) (*geminiOMRPayload, geminiBatchUsage, error) {
			return ask(ctx, picture, instructions, how)
		})
	})
	if err != nil {
		return nil, used
	}
	if bars := (stripRead{payload: payload}).bars(); len(bars) == 1 {
		return bars[0], used
	}
	return nil, used
}

// timeOf names the time signature of bars this many sixteenths long.
func timeOf(length float64) model.TimeSignature {
	eighths := int(math.Round(length / 2))
	if eighths%2 == 0 {
		return model.TimeSignature{Numerator: eighths / 2, Denominator: 4}
	}
	return model.TimeSignature{Numerator: eighths, Denominator: 8}
}
