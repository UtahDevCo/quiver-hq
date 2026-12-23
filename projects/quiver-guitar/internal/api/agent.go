package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"sort"
	"strings"

	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func (s *Server) handleSongAgent(w http.ResponseWriter, r *http.Request) {
	songID := r.PathValue("id")

	var req model.AgentRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 2<<20)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error())
		return
	}
	if req.BarStart < 0 || req.BarEnd < req.BarStart {
		writeError(w, http.StatusBadRequest, "barStart must be >= 0 and barEnd must be >= barStart")
		return
	}

	song, err := s.Store.GetSong(r.Context(), songID)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "song not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	scoped := extractScopedMeasures(song, req.BarStart, req.BarEnd)
	if len(scoped) == 0 {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("no measures found in range [%d..%d]", req.BarStart, req.BarEnd))
		return
	}

	ts := song.TimeSignature
	if ts.Numerator <= 0 || ts.Denominator <= 0 {
		ts = model.TimeSignature{Numerator: 4, Denominator: 4}
	}

	after, explanation, summary := applyAgentEdit(scoped, req.Prompt, ts)
	postIssues := validateMeasures(after, ts)

	beforeBytes, err := json.Marshal(scoped)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "marshal before measures: "+err.Error())
		return
	}
	afterBytes, err := json.Marshal(after)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "marshal after measures: "+err.Error())
		return
	}

	patch := &model.MeasurePatch{
		SongID:     songID,
		BarStart:   req.BarStart,
		BarEnd:     req.BarEnd,
		Author:     "Scoring Agent",
		Summary:    summary,
		BeforeJSON: string(beforeBytes),
		AfterJSON:  string(afterBytes),
		Status:     "pending",
	}

	savedPatch, err := s.Store.CreatePatch(r.Context(), patch)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "save agent patch: "+err.Error())
		return
	}

	if postIssues == nil {
		postIssues = []string{}
	}

	writeJSON(w, http.StatusOK, model.AgentResponse{
		Explanation:      explanation,
		ValidationIssues: postIssues,
		Patch:            savedPatch,
	})
}

func extractScopedMeasures(song *model.SongAST, barStart, barEnd int) []model.Measure {
	var out []model.Measure
	for _, sec := range song.Sections {
		for _, m := range sec.Measures {
			if m.Index >= barStart && m.Index <= barEnd {
				out = append(out, cloneMeasure(m))
			}
		}
	}
	return out
}

func cloneMeasure(m model.Measure) model.Measure {
	cp := m
	if len(m.Lyrics) > 0 {
		cp.Lyrics = append([]model.LyricPoint(nil), m.Lyrics...)
	}
	cp.Beats = make([]model.Beat, len(m.Beats))
	for i, b := range m.Beats {
		nb := b
		nb.Notes = append([]model.Note{}, b.Notes...)
		cp.Beats[i] = nb
	}
	return cp
}

// validateMeasures checks guitar playability and rhythmic integrity for each measure:
// 1. Distinct strings per simultaneous beat (1..6)
// 2. Fret >= 0 (and <= 24)
// 3. Hand span <= 4 frets (ignoring open strings)
// 4. Rhythmic duration sum == numerator / denominator
func validateMeasures(measures []model.Measure, ts model.TimeSignature) []string {
	var issues []string
	expectedDur := float64(ts.Numerator) / float64(ts.Denominator)

	for _, m := range measures {
		var sum float64
		for bi, b := range m.Beats {
			if b.Duration <= 0 {
				issues = append(issues, fmt.Sprintf("bar %d beat %d: invalid duration %d", m.Index, bi, b.Duration))
			} else {
				d := 1.0 / float64(b.Duration)
				if b.Dotted {
					d *= 1.5
				}
				sum += d
			}

			seenStrings := make(map[int]bool, len(b.Notes))
			minFret := 999
			maxFret := -1
			for _, n := range b.Notes {
				if n.String < 1 || n.String > 6 {
					issues = append(issues, fmt.Sprintf("bar %d beat %d: string %d out of range [1..6]", m.Index, bi, n.String))
					continue
				}
				if seenStrings[n.String] {
					issues = append(issues, fmt.Sprintf("bar %d beat %d: duplicate string %d in simultaneous beat", m.Index, bi, n.String))
				}
				seenStrings[n.String] = true

				if n.Fret < 0 || n.Fret > 24 {
					issues = append(issues, fmt.Sprintf("bar %d beat %d: fret %d out of range [0..24] on string %d", m.Index, bi, n.Fret, n.String))
					continue
				}
				if n.Fret > 0 && !strings.EqualFold(strings.TrimSpace(n.Technique), "nh") {
					if n.Fret < minFret {
						minFret = n.Fret
					}
					if n.Fret > maxFret {
						maxFret = n.Fret
					}
				}
			}
			if maxFret > 0 && minFret < 999 && (maxFret-minFret) > 4 {
				issues = append(issues, fmt.Sprintf("bar %d beat %d: fret span %d (%d..%d) exceeds 4-fret hand span", m.Index, bi, maxFret-minFret, minFret, maxFret))
			}
		}

		if math.Abs(sum-expectedDur) > 0.001 {
			issues = append(issues, fmt.Sprintf("bar %d: rhythmic sum %.4f does not match %d/%d (%.4f)", m.Index, sum, ts.Numerator, ts.Denominator, expectedDur))
		}
	}

	return issues
}

func barsText(measures []model.Measure) string {
	first, last := measures[0].Index+1, measures[len(measures)-1].Index+1
	if first == last {
		return fmt.Sprintf("bar %d", first)
	}
	return fmt.Sprintf("bars %d to %d", first, last)
}

func applyAgentEdit(before []model.Measure, prompt string, ts model.TimeSignature) ([]model.Measure, string, string) {
	lower := strings.ToLower(strings.TrimSpace(prompt))

	after := make([]model.Measure, len(before))
	for i, m := range before {
		after[i] = cloneMeasure(m)
	}

	switch {
	case strings.Contains(lower, "simplif") || strings.Contains(lower, "easier") || strings.Contains(lower, "easy") || strings.Contains(lower, "stretch") || strings.Contains(lower, "3-fret") || strings.Contains(lower, "box"):
		maxSpan := 4
		if strings.Contains(lower, "3-fret") {
			maxSpan = 3
		}
		adjustedBeats := 0
		for i := range after {
			adjustedBeats += simplifyMeasureFrets(&after[i], maxSpan)
		}
		summary := fmt.Sprintf("Smaller stretches: no more than %d frets in %s.", maxSpan, barsText(before))
		explanation := fmt.Sprintf("Changed %d beats so your hand never stretches past %d frets. The melody is the same.", adjustedBeats, maxSpan)
		return after, explanation, summary

	case strings.Contains(lower, "travis") || strings.Contains(lower, "arpeggio") || strings.Contains(lower, "pick"):
		for i := range after {
			applyTravisPattern(&after[i], ts)
		}
		summary := fmt.Sprintf("Travis picking in %s.", barsText(before))
		explanation := "Eighth notes that alternate bass and treble over each chord. The lyrics stay put."
		return after, explanation, summary

	case strings.Contains(lower, "rhythm") || strings.Contains(lower, "fix") || strings.Contains(lower, "4/4"):
		fixed := 0
		for i := range after {
			if normalizeMeasureRhythm(&after[i], ts) {
				fixed++
			}
			sanitizeMeasurePlayability(&after[i])
		}
		summary := fmt.Sprintf("Note lengths in %s now add up to %d/%d.", barsText(before), ts.Numerator, ts.Denominator)
		explanation := fmt.Sprintf("Fixed %d of %d bars.", fixed, len(after))
		return after, explanation, summary

	default:
		for i := range after {
			sanitizeMeasurePlayability(&after[i])
			normalizeMeasureRhythm(&after[i], ts)
			addPlayableVariation(&after[i])
		}
		summary := fmt.Sprintf("A variation on %s with the same chords and lyrics.", barsText(before))
		explanation := "The chords and lyrics stay the same."
		return after, explanation, summary
	}
}

// simplifyMeasureFrets clamps wide fret spans to maxSpan while keeping the highest-pitched note (lowest string index) intact.
func simplifyMeasureFrets(m *model.Measure, maxSpan int) int {
	adjusted := 0
	for bi := range m.Beats {
		notes := m.Beats[bi].Notes
		if len(notes) == 0 {
			continue
		}
		// Find top melody note (smallest string number, since string 1 is highest pitch)
		topIdx := 0
		for i := 1; i < len(notes); i++ {
			if notes[i].String < notes[topIdx].String {
				topIdx = i
			}
		}
		anchorFret := notes[topIdx].Fret
		// If top note is open, anchor to the highest fretted note
		if anchorFret == 0 {
			for _, n := range notes {
				if n.Fret > anchorFret {
					anchorFret = n.Fret
				}
			}
		}
		if anchorFret == 0 {
			continue
		}

		changed := false
		lowBound := anchorFret - maxSpan
		if lowBound < 1 {
			lowBound = 1
		}
		highBound := anchorFret + maxSpan

		for i := range notes {
			if i == topIdx || notes[i].Fret == 0 {
				continue
			}
			if notes[i].Fret < lowBound {
				notes[i].Fret = lowBound
				changed = true
			} else if notes[i].Fret > highBound {
				notes[i].Fret = highBound
				changed = true
			}
		}

		// Also if single-note or compact beat, ensure fret <= 12 when simplifying high stretches
		if !changed && len(notes) > 1 {
			// Ensure span <= maxSpan across all fretted notes
			minF, maxF := 999, 0
			for _, n := range notes {
				if n.Fret > 0 {
					if n.Fret < minF {
						minF = n.Fret
					}
					if n.Fret > maxF {
						maxF = n.Fret
					}
				}
			}
			if maxF-minF > maxSpan {
				for i := range notes {
					if i != topIdx && notes[i].Fret > 0 && notes[i].Fret-minF > maxSpan {
						notes[i].Fret = minF + maxSpan
						changed = true
					}
				}
			}
		}

		if changed {
			adjusted++
		}
		m.Beats[bi].Notes = dedupeNotesByString(notes)
	}
	return adjusted
}

type travisShape struct {
	bass1   model.Note
	bass2   model.Note
	treble1 model.Note
	treble2 model.Note
	treble3 model.Note
}

func chordTravisShape(chord string, fallback []model.Note) travisShape {
	shapes := map[string]travisShape{
		"G":    {model.Note{String: 6, Fret: 3, Finger: 3}, model.Note{String: 4, Fret: 0}, model.Note{String: 3, Fret: 0}, model.Note{String: 2, Fret: 0}, model.Note{String: 1, Fret: 3, Finger: 4}},
		"Em":   {model.Note{String: 6, Fret: 0}, model.Note{String: 4, Fret: 2, Finger: 2}, model.Note{String: 3, Fret: 0}, model.Note{String: 2, Fret: 0}, model.Note{String: 1, Fret: 0}},
		"C":    {model.Note{String: 5, Fret: 3, Finger: 3}, model.Note{String: 4, Fret: 2, Finger: 2}, model.Note{String: 3, Fret: 0}, model.Note{String: 2, Fret: 1, Finger: 1}, model.Note{String: 1, Fret: 0}},
		"D":    {model.Note{String: 4, Fret: 0}, model.Note{String: 3, Fret: 2, Finger: 1}, model.Note{String: 2, Fret: 3, Finger: 3}, model.Note{String: 1, Fret: 2, Finger: 2}, model.Note{String: 2, Fret: 3, Finger: 3}},
		"A":    {model.Note{String: 5, Fret: 0}, model.Note{String: 4, Fret: 2, Finger: 1}, model.Note{String: 3, Fret: 2, Finger: 2}, model.Note{String: 2, Fret: 2, Finger: 3}, model.Note{String: 1, Fret: 0}},
		"C#m7": {model.Note{String: 5, Fret: 4, Finger: 3}, model.Note{String: 4, Fret: 2, Finger: 1}, model.Note{String: 3, Fret: 4, Finger: 4}, model.Note{String: 2, Fret: 2, Finger: 1}, model.Note{String: 1, Fret: 0}},
		"F#m7": {model.Note{String: 6, Fret: 2, Finger: 1}, model.Note{String: 4, Fret: 2, Finger: 2}, model.Note{String: 3, Fret: 2, Finger: 3}, model.Note{String: 2, Fret: 2, Finger: 4}, model.Note{String: 1, Fret: 0}},
		"F#m":  {model.Note{String: 6, Fret: 2, Finger: 1}, model.Note{String: 4, Fret: 4, Finger: 3}, model.Note{String: 3, Fret: 2, Finger: 1}, model.Note{String: 2, Fret: 2, Finger: 1}, model.Note{String: 1, Fret: 2, Finger: 1}},
		"Bm7":  {model.Note{String: 5, Fret: 2, Finger: 1}, model.Note{String: 4, Fret: 4, Finger: 3}, model.Note{String: 3, Fret: 2, Finger: 1}, model.Note{String: 2, Fret: 3, Finger: 2}, model.Note{String: 1, Fret: 2, Finger: 1}},
		"A/E":  {model.Note{String: 6, Fret: 0}, model.Note{String: 4, Fret: 2, Finger: 1}, model.Note{String: 3, Fret: 2, Finger: 2}, model.Note{String: 2, Fret: 2, Finger: 3}, model.Note{String: 1, Fret: 0}},
		"G/B":  {model.Note{String: 5, Fret: 2, Finger: 1}, model.Note{String: 4, Fret: 0}, model.Note{String: 3, Fret: 0}, model.Note{String: 2, Fret: 3, Finger: 3}, model.Note{String: 1, Fret: 0}},
		"D/E":  {model.Note{String: 6, Fret: 0}, model.Note{String: 4, Fret: 0}, model.Note{String: 3, Fret: 2, Finger: 1}, model.Note{String: 2, Fret: 3, Finger: 3}, model.Note{String: 1, Fret: 2, Finger: 2}},
		"D/F#": {model.Note{String: 6, Fret: 2, Finger: 1}, model.Note{String: 4, Fret: 0}, model.Note{String: 3, Fret: 2, Finger: 2}, model.Note{String: 2, Fret: 3, Finger: 4}, model.Note{String: 1, Fret: 2, Finger: 3}},
	}
	if sh, ok := shapes[chord]; ok {
		return sh
	}
	// Fallback from existing bar notes
	bass := model.Note{String: 5, Fret: 0}
	if len(fallback) > 0 {
		bass = fallback[0]
	}
	return travisShape{
		bass1:   bass,
		bass2:   model.Note{String: 4, Fret: 0},
		treble1: model.Note{String: 3, Fret: 0},
		treble2: model.Note{String: 2, Fret: 0},
		treble3: model.Note{String: 1, Fret: 0},
	}
}

func applyTravisPattern(m *model.Measure, ts model.TimeSignature) {
	// Collect existing lyrics to preserve them across beats
	var lyrics []string
	var fallbackNotes []model.Note
	for _, b := range m.Beats {
		if b.Lyric != "" {
			lyrics = append(lyrics, b.Lyric)
		}
		if len(fallbackNotes) == 0 && len(b.Notes) > 0 {
			fallbackNotes = b.Notes
		}
	}

	sh := chordTravisShape(m.Chord, fallbackNotes)
	// Bass and treble alternate, opening on a pinch: p+m p i a p m p i.
	pattern := []struct {
		note   model.Note
		finger string
	}{
		{sh.bass1, "p"}, {sh.bass2, "p"}, {sh.treble1, "i"}, {sh.treble3, "a"},
		{sh.bass1, "p"}, {sh.treble2, "m"}, {sh.bass2, "p"}, {sh.treble1, "i"},
	}
	eighths := max(1, 8*ts.Numerator/ts.Denominator)
	beats := make([]model.Beat, eighths)
	fingers := make([]string, eighths)
	for i := range beats {
		step := pattern[i%len(pattern)]
		beats[i] = model.Beat{Duration: 8, Notes: []model.Note{step.note}}
		fingers[i] = step.finger
	}
	beats[0].Chord = m.Chord
	beats[0].Notes = dedupeNotesByString([]model.Note{sh.bass1, sh.treble2})
	fingers[0] = "p+m"
	for i, l := range lyrics {
		if i < len(beats) {
			beats[i].Lyric = l
		}
	}
	m.StrumPattern = strings.Join(fingers, " ")
	m.Beats = beats
}

func normalizeMeasureRhythm(m *model.Measure, ts model.TimeSignature) bool {
	expected := float64(ts.Numerator) / float64(ts.Denominator)
	var sum float64
	for _, b := range m.Beats {
		if b.Duration > 0 {
			d := 1.0 / float64(b.Duration)
			if b.Dotted {
				d *= 1.5
			}
			sum += d
		}
	}
	if math.Abs(sum-expected) <= 0.001 && len(m.Beats) > 0 {
		return false
	}

	// Rebuild cleanly into 4 quarter notes (or ts.Numerator beats of ts.Denominator)
	count := ts.Numerator
	if count <= 0 {
		count = 4
	}
	dur := ts.Denominator
	if dur <= 0 {
		dur = 4
	}

	newBeats := make([]model.Beat, count)
	for i := 0; i < count; i++ {
		if i < len(m.Beats) {
			nb := m.Beats[i]
			nb.Duration = dur
			nb.Dotted = false
			newBeats[i] = nb
		} else {
			var notes []model.Note
			if len(m.Beats) > 0 {
				notes = append([]model.Note(nil), m.Beats[len(m.Beats)-1].Notes...)
			} else {
				notes = []model.Note{{String: 6, Fret: 0}}
			}
			newBeats[i] = model.Beat{
				Duration: dur,
				Notes:    notes,
			}
		}
	}
	if newBeats[0].Chord == "" && m.Chord != "" {
		newBeats[0].Chord = m.Chord
	}
	m.Beats = newBeats
	return true
}

func sanitizeMeasurePlayability(m *model.Measure) {
	for bi := range m.Beats {
		var clean []model.Note
		for _, n := range m.Beats[bi].Notes {
			if n.String < 1 || n.String > 6 {
				continue
			}
			if n.Fret < 0 {
				n.Fret = 0
			}
			if n.Fret > 24 {
				n.Fret = 24
			}
			clean = append(clean, n)
		}
		m.Beats[bi].Notes = dedupeNotesByString(clean)
	}
	simplifyMeasureFrets(m, 4)
}

func addPlayableVariation(m *model.Measure) {
	// Add a gentle syncopated strum/arpeggio accent on the last beat if it's a quarter note
	if len(m.Beats) == 0 {
		return
	}
	last := m.Beats[len(m.Beats)-1]
	if last.Duration == 4 && !last.Dotted && len(last.Notes) > 0 {
		// Split last quarter into two 8ths: chord hit + top melody echo
		top := last.Notes[len(last.Notes)-1]
		firstHalf := last
		firstHalf.Duration = 8
		secondHalf := model.Beat{
			Duration: 8,
			Notes:    []model.Note{top},
		}
		m.Beats = append(m.Beats[:len(m.Beats)-1], firstHalf, secondHalf)
	}
}

func dedupeNotesByString(notes []model.Note) []model.Note {
	seen := make(map[int]bool, len(notes))
	var out []model.Note
	for _, n := range notes {
		if !seen[n.String] {
			seen[n.String] = true
			out = append(out, n)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].String > out[j].String
	})
	return out
}
