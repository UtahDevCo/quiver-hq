package pdfomr

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// Output tokens are most of what a transcription costs. One short string per beat takes about
// a quarter of the tokens that nested JSON does, and reads as accurately.
const compactFormat = `
Return JSON. Write each beat as one compact string:
  duration ("1","2","4","8","16", with "." after it when dotted, or "t" when it sits under a printed 3 bracket as part of a triplet), then each note as string/fret with an optional technique code, then ^chord if a chord symbol sits above that beat, then ~lyric last if a syllable sits under it.
Examples: "8 2/1h 3/0 4/2 ^C ~why" is an eighth note C chord with a hammer-on on string 2; "4. 6/3" is a dotted quarter; "8t 1/2" is one of three triplet eighths; "4" alone is a quarter rest.
Put ? straight after the duration ("8? 2/1") on each beat you worked out instead of reading from the TAB. A bar with nothing left to go on is a single "1?".
Omit keySignature, tempo, capo, tuningId and timeSignature unless printed in this image.
`

func compactResponseSchema() map[string]any {
	integer := map[string]any{"type": "integer"}
	text := map[string]any{"type": "string"}
	list := func(items map[string]any) map[string]any {
		return map[string]any{"type": "array", "items": items}
	}
	return map[string]any{
		"type": "object",
		"properties": map[string]any{
			"keySignature":  text,
			"tempo":         map[string]any{"type": "number"},
			"capo":          integer,
			"firstBar":      integer,
			"tuningId":      text,
			"timeSignature": map[string]any{"type": "object", "properties": map[string]any{"numerator": integer, "denominator": integer}},
			"sections": list(map[string]any{
				"type":       "object",
				"properties": map[string]any{"name": text, "measures": list(list(text))},
				"required":   []string{"measures"},
			}),
		},
		"required": []string{"sections"},
	}
}

func parseCompactOMR(raw string) (*geminiOMRPayload, error) {
	raw = strings.TrimSpace(raw)
	raw = strings.TrimSuffix(strings.TrimPrefix(strings.TrimPrefix(raw, "```json"), "```"), "```")
	var in struct {
		geminiOMRPayload
		Sections []struct {
			Name     string     `json:"name"`
			Measures [][]string `json:"measures"`
		} `json:"sections"`
	}
	if err := json.Unmarshal([]byte(raw), &in); err != nil {
		return nil, err
	}
	out := in.geminiOMRPayload
	for _, sec := range in.Sections {
		section := geminiOMRSection{Name: sec.Name}
		for _, beats := range sec.Measures {
			var measure geminiOMRMeasure
			for _, text := range beats {
				beat, err := parseCompactBeat(text)
				if err != nil {
					return nil, err
				}
				measure.Beats = append(measure.Beats, beat)
			}
			section.Measures = append(section.Measures, measure)
		}
		out.Sections = append(out.Sections, section)
	}
	return &out, nil
}

var compactLength = regexp.MustCompile(`^(\d{1,2})([.t?]*)$`)

var compactNote = regexp.MustCompile(`^([1-6])/(\d{1,2}|[xX])([a-zA-Z]*)$`)

func parseCompactBeat(text string) (geminiOMRBeat, error) {
	music, lyric, _ := strings.Cut(text, "~")
	fields := strings.Fields(music)
	if len(fields) == 0 {
		return geminiOMRBeat{}, fmt.Errorf("beat %q has no duration", text)
	}
	length := compactLength.FindStringSubmatch(fields[0])
	if length == nil {
		return geminiOMRBeat{}, fmt.Errorf("beat %q has no duration", text)
	}
	duration, _ := strconv.Atoi(length[1])
	beat := geminiOMRBeat{Duration: flexInt(duration), Dotted: strings.Contains(length[2], "."), Triplet: strings.Contains(length[2], "t"), Guessed: strings.Contains(length[2], "?"), Lyric: strings.TrimSpace(lyric), Notes: []geminiOMRNote{}}
	for _, field := range fields[1:] {
		if chord, ok := strings.CutPrefix(field, "^"); ok {
			beat.Chord = chord
			continue
		}
		m := compactNote.FindStringSubmatch(field)
		if m == nil {
			continue
		}
		str, _ := strconv.Atoi(m[1])
		note := geminiOMRNote{String: flexInt(str), Technique: strings.ToLower(m[3])}
		if fret, err := strconv.Atoi(m[2]); err == nil {
			note.Fret = flexInt(fret)
		} else {
			note.Technique = "x"
		}
		beat.Notes = append(beat.Notes, note)
	}
	return beat, nil
}
