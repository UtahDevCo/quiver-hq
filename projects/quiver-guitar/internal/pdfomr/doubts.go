package pdfomr

import (
	"errors"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

var errNothingToRead = errors.New("this part of the scan is blank")

type stripRead struct {
	payload *geminiOMRPayload // nil when the strip couldn't be read
	noTab   bool
}

func (r stripRead) bars() (bars []*geminiOMRMeasure) {
	if r.payload == nil {
		return nil
	}
	for s := range r.payload.Sections {
		for m := range r.payload.Sections[s].Measures {
			bars = append(bars, &r.payload.Sections[s].Measures[m])
		}
	}
	return bars
}

// A bigger jump between two printed bar numbers is more likely a misread number.
const mostBarsLost = 12

// markDoubts flags the bars to compare with the page and puts empty bars where a strip couldn't
// be read, using the printed bar numbers to tell how many.
func markDoubts(reads []stripRead) {
	lost := map[int]int{}
	for i, r := range reads {
		if r.payload == nil {
			lost[i] = 1
		}
		if r.noTab {
			for _, bar := range r.bars() {
				bar.Check = model.CheckGuessed
			}
		}
	}

	last := -1
	for i, r := range reads {
		if r.payload == nil || r.payload.FirstBar <= 0 {
			continue
		}
		if last >= 0 {
			checkCount(reads, lost, last, i)
		}
		last = i
	}

	for i, n := range lost {
		empty := geminiOMRSection{Measures: make([]geminiOMRMeasure, n)}
		for m := range empty.Measures {
			empty.Measures[m] = geminiOMRMeasure{Check: model.CheckMissing, Beats: []geminiOMRBeat{{Duration: 1}}}
		}
		reads[i].payload = &geminiOMRPayload{Sections: []geminiOMRSection{empty}}
	}
}

// checkCount compares the bars read between two printed bar numbers with what the numbers say.
func checkCount(reads []stripRead, lost map[int]int, from, to int) {
	short := int(reads[to].payload.FirstBar - reads[from].payload.FirstBar)
	if short <= 0 {
		return
	}
	var final *geminiOMRMeasure
	firstLost := -1
	for i := from; i < to; i++ {
		if reads[i].payload == nil {
			if firstLost < 0 {
				firstLost = i
			}
			continue
		}
		bars := reads[i].bars()
		short -= len(bars)
		if len(bars) > 0 {
			final = bars[len(bars)-1]
		}
	}
	if absInt(short) > mostBarsLost {
		return
	}
	switch {
	case firstLost >= 0 && short >= 0:
		for i := from; i < to; i++ {
			if _, ok := lost[i]; ok {
				lost[i] = 0
			}
		}
		lost[firstLost] = short
	case short != 0 && final != nil && final.Check == "":
		final.Check = model.CheckCount
	}
}

func barCheck(bar geminiOMRMeasure) string {
	guessed, notes := false, 0
	for _, beat := range bar.Beats {
		guessed = guessed || beat.Guessed
		notes += len(beat.Notes)
	}
	doubtful := guessed || bar.Check == model.CheckGuessed
	switch {
	case guessed && notes == 0:
		return model.CheckMissing
	case doubtful:
		return model.CheckGuessed
	}
	return bar.Check
}

func allMissing(sections []model.Section) bool {
	for _, s := range sections {
		for _, m := range s.Measures {
			if m.Check != model.CheckMissing {
				return false
			}
		}
	}
	return true
}
