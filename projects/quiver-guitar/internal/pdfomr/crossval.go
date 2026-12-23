package pdfomr

import (
	"fmt"
	"math"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

// OmrNoteCandidate represents a single note jointly extracted from the standard staff
// and the guitar TAB beneath it.
type OmrNoteCandidate struct {
	MeasureIndex    int     `json:"measureIndex"`
	BeatIndex       int     `json:"beatIndex"`
	StaffMidi       int     `json:"staffMidi"`
	String          int     `json:"string"` // 1 (high E) .. 6 (low E)
	Fret            int     `json:"fret"`
	StaffConfidence float64 `json:"staffConfidence"`
	TabConfidence   float64 `json:"tabConfidence"`
}

// CrossValidateNotes verifies each candidate note against the mathematical identity
// staffMidi == tuning[6 - string] + fret (also accepting +12 guitar octave transposition).
// It returns aggregate confidence in [0, 1], status ("verified" | "amber" | "error"),
// and any detected OmrMismatch entries with SuggestedFret recommendations.
func CrossValidateNotes(candidates []OmrNoteCandidate, tuningStrings []int) (confidence float64, status string, mismatches []model.OmrMismatch) {
	mismatches = []model.OmrMismatch{}
	if len(tuningStrings) != 6 {
		tuningStrings = model.StandardTunings["e-standard"].Strings
	}
	if len(candidates) == 0 {
		return 1.0, "verified", mismatches
	}

	var totalConf float64
	for _, c := range candidates {
		noteConf := noteConfidence(c.StaffConfidence, c.TabConfidence)

		if c.String < 1 || c.String > 6 {
			mismatches = append(mismatches, model.OmrMismatch{
				MeasureIndex:      c.MeasureIndex,
				BeatIndex:         c.BeatIndex,
				String:            c.String,
				Fret:              c.Fret,
				ExpectedTabMidi:   0,
				DetectedStaffMidi: c.StaffMidi,
				DeltaSemitones:    0,
				SuggestedFret:     -1,
				Message:           fmt.Sprintf("Bar %d beat %d: invalid guitar string %d (expected 1..6)", c.MeasureIndex+1, c.BeatIndex+1, c.String),
			})
			totalConf += noteConf * 0.4
			continue
		}

		openMidi := tuningStrings[6-c.String]
		expectedTabMidi := openMidi + c.Fret

		// Accept exact sounding pitch or +12 written guitar octave transposition.
		if c.StaffMidi == expectedTabMidi || c.StaffMidi == expectedTabMidi+12 {
			totalConf += noteConf
			continue
		}

		// Pick the smaller octave-adjusted delta.
		d0 := c.StaffMidi - expectedTabMidi
		d12 := (c.StaffMidi - 12) - expectedTabMidi
		delta := d0
		if absInt(d12) < absInt(d0) {
			delta = d12
		}

		suggested := suggestFret(c.StaffMidi, openMidi, c.Fret)
		msg := fmt.Sprintf(
			"Bar %d beat %d: staff MIDI %d disagrees with string %d fret %d (expected MIDI %d, delta %+d st)",
			c.MeasureIndex+1, c.BeatIndex+1, c.StaffMidi, c.String, c.Fret, expectedTabMidi, delta,
		)
		if suggested >= 0 {
			msg += fmt.Sprintf(" — suggested fret %d", suggested)
		}

		mismatches = append(mismatches, model.OmrMismatch{
			MeasureIndex:      c.MeasureIndex,
			BeatIndex:         c.BeatIndex,
			String:            c.String,
			Fret:              c.Fret,
			ExpectedTabMidi:   expectedTabMidi,
			DetectedStaffMidi: c.StaffMidi,
			DeltaSemitones:    delta,
			SuggestedFret:     suggested,
			Message:           msg,
		})
		totalConf += noteConf * 0.6
	}

	confidence = totalConf / float64(len(candidates))
	if confidence < 0 {
		confidence = 0
	}
	if confidence > 1 {
		confidence = 1
	}
	confidence = math.Round(confidence*1000) / 1000

	switch {
	case confidence < 0.5:
		status = "error"
	case len(mismatches) > 0 || confidence < 0.85:
		status = "amber"
	default:
		status = "verified"
	}
	return confidence, status, mismatches
}

func noteConfidence(staffConf, tabConf float64) float64 {
	if staffConf <= 0 && tabConf <= 0 {
		return 0.92
	}
	if staffConf <= 0 {
		return clamp01(tabConf)
	}
	if tabConf <= 0 {
		return clamp01(staffConf)
	}
	return clamp01((staffConf + tabConf) / 2.0)
}

func suggestFret(staffMidi, openMidi, currentFret int) int {
	f0 := staffMidi - openMidi
	f12 := (staffMidi - 12) - openMidi

	ok0 := f0 >= 0 && f0 <= 22
	ok12 := f12 >= 0 && f12 <= 22

	switch {
	case ok0 && ok12:
		if absInt(f12-currentFret) < absInt(f0-currentFret) {
			return f12
		}
		return f0
	case ok0:
		return f0
	case ok12:
		return f12
	default:
		return -1
	}
}

func absInt(x int) int {
	if x < 0 {
		return -x
	}
	return x
}

func clamp01(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}
