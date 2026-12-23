package api

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func TestTravisPickingFillsAnyMeter(t *testing.T) {
	for _, ts := range []model.TimeSignature{{Numerator: 4, Denominator: 4}, {Numerator: 3, Denominator: 4}, {Numerator: 6, Denominator: 8}} {
		bars := []model.Measure{{Index: 2, Chord: "C", Beats: []model.Beat{{Duration: 4, Notes: []model.Note{{String: 5, Fret: 3}}}}}}
		after, _, _ := applyAgentEdit(bars, "travis picking", ts)
		if issues := validateMeasures(after, ts); len(issues) > 0 {
			t.Errorf("%d/%d: %v", ts.Numerator, ts.Denominator, issues)
		}
	}
}

func TestAgentKeepsRestsAsEmptyLists(t *testing.T) {
	bars := []model.Measure{{Index: 0, Beats: []model.Beat{{Duration: 1, Notes: []model.Note{}}}}}
	after, _, _ := applyAgentEdit(bars, "make it easier", model.TimeSignature{Numerator: 4, Denominator: 4})
	raw, err := json.Marshal(after)
	if err != nil || strings.Contains(string(raw), "null") {
		t.Fatalf("rests came back as %s (%v)", raw, err)
	}
}
