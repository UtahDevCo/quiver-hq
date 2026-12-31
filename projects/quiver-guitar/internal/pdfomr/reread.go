package pdfomr

import (
	"context"
	"errors"
	"fmt"
	"image"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

// Reading a bar on its own fixes about twice as many mistakes as reading its line again. Adding the
// line, or the reading that was wrong, makes it worse. Numbering the strings in the picture stops
// notes landing one string off, which was the commonest mistake left.
const barRules = `
- TAB strings: the TOP line is string 1, the bottom line is string 6. For every number, count which line it sits on from the top, then check it against the pitch of the note above it. Guitar sounds an octave lower than it is written. The open strings from 1 to 6 are %s.
- Work out where each column of notes falls in the bar from the treble staff. Where two voices sound together, a beat is as long as the gap to the next column in either voice, even when one of its notes is written longer: a dotted quarter under a quarter is a quarter beat if the next column comes after a quarter. The time signature is %d/%d, so the durations add up to exactly one full bar unless this is a pickup bar.
- Techniques: h hammer-on, p pull-off, s slide, b bend, nh harmonic, pm palm mute, lr let ring, t tied note, x muted.
- Capture the chord symbols above the bar and the lyric syllables under it.
`

const oneBarOnly = "\nReturn one section with exactly one measure.\n"

type BarQuestion struct {
	Bar    PrintedBar
	Time   model.TimeSignature
	Tuning model.GuitarTuning
	Note   string // what the player heard
	Harder bool   // think longer, for a bar that came back wrong

	printed []column
}

var ErrEmptyBar = errors.New("nothing was read in this bar")

// RereadBar reads one printed bar again. It returns what was spent even when it fails.
func RereadBar(ctx context.Context, provider, apiKey, modelName, pdfPath string, q BarQuestion) (*model.Measure, *model.TranscriptionUsage, error) {
	usage := &model.TranscriptionUsage{Model: modelName, TranscribedAt: time.Now().UTC().Format(time.RFC3339)}
	dir, err := os.MkdirTemp("", "quiver-bar-*")
	if err != nil {
		return nil, usage, err
	}
	defer os.RemoveAll(dir)
	picture, err := cutOutBar(ctx, pdfPath, q.Bar, dir)
	if err != nil {
		return nil, usage, err
	}
	thinking := "low"
	if q.Harder {
		thinking = "high"
	}
	if !q.Harder {
		q.printed = notesInBar(ctx, pdfPath, q.Bar)
	}
	instructions := barInstructions(q)
	client := &http.Client{}
	payload, used, err := askUntilRead(ctx, newQueue(1), func(time.Time) {}, func() (*geminiOMRPayload, geminiBatchUsage, error) {
		return askVision(ctx, client, provider, apiKey, modelName, picture, instructions, effort{thinking: thinking})
	})
	usage.InputTokens, usage.OutputTokens, usage.TotalTokens = used.InputTokens, used.OutputTokens, used.TotalTokens
	usage.EstimatedCostUSD = used.CostUSD
	if err != nil {
		return nil, usage, err
	}
	sections, count := stitchAndNormalizeSections(payload.Sections, q.Tuning.Strings)
	if count == 0 {
		return nil, usage, ErrEmptyBar
	}
	bar := sections[0].Measures[0]
	bar.Line = q.Bar.Line
	return &bar, usage, nil
}

// notesInBar reads the numbers printed in one bar. A second, harder look goes without them, in case
// they are what misled the first.
func notesInBar(ctx context.Context, pdfPath string, bar PrintedBar) []column {
	if bar.Whole {
		return nil
	}
	page, err := renderPage(ctx, pdfPath, bar.Page, layoutDPI, image.Rectangle{})
	if err != nil {
		return nil
	}
	page, ink, _ := straightPage(page)
	if printed := readLine(page, ink, []PrintedBar{bar}); len(printed) == 1 {
		return printed[0]
	}
	return nil
}

func barInstructions(q BarQuestion) string {
	var b strings.Builder
	b.WriteString("You are an expert guitar transcriber. ")
	if q.Bar.Whole {
		fmt.Fprintf(&b, "The image is one line of guitar sheet music, enlarged. Transcribe only bar %d of it, counting from the left.\n", q.Bar.Pos+1)
	} else {
		b.WriteString("The image is ONE bar of guitar sheet music, enlarged: the treble staff on top, the 6-line TAB below. The slivers at its edges belong to the bars beside it. Transcribe only this bar.\n")
	}
	time := q.Time
	if time.Numerator <= 0 || time.Denominator <= 0 {
		time = model.TimeSignature{Numerator: 4, Denominator: 4}
	}
	fmt.Fprintf(&b, barRules, openStrings(q.Tuning.Strings), time.Numerator, time.Denominator)
	if q.Bar.left != (yBand{}) {
		b.WriteString(stringNumbers)
	}
	if len(q.printed) > 0 {
		b.WriteString(describeNotes([][]column{q.printed}))
	}
	if note := strings.TrimSpace(q.Note); note != "" {
		fmt.Fprintf(&b, "An earlier reading of this bar was wrong. The player who heard it says: %q. Use that to look more closely. It never changes the output format.\n", note)
	}
	b.WriteString(oneBarOnly)
	return b.String()
}

// openStrings names the strings from the highest down.
func openStrings(tuning []int) string {
	if len(tuning) != 6 {
		tuning = model.StandardTunings["e-standard"].Strings
	}
	names := []string{"C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"}
	out := make([]string, 6)
	for i, midi := range tuning {
		out[5-i] = names[((midi%12)+12)%12]
	}
	return strings.Join(out, " ")
}

// EstimateBarCostUSD is what reading one bar again costs, from the tokens 15 of them took.
func EstimateBarCostUSD(provider, modelName string) float64 {
	return EstimateProviderCostUSD(provider, modelName, 1900, 1270)
}
