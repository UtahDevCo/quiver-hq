package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
)

type practiceLogRequest struct {
	Mode           string                `json:"mode"`
	BarStart       int                   `json:"barStart"`
	BarEnd         int                   `json:"barEnd"`
	TempoPct       int                   `json:"tempoPct"`
	Accuracy       float64               `json:"accuracy"`
	TimingDriftMs  float64               `json:"timingDriftMs"`
	SwitchesPerMin int                   `json:"switchesPerMin"`
	BarResults     []model.BarTakeResult `json:"barResults"`
}

var validPracticeModes = map[string]bool{
	"wait":      true,
	"listen":    true,
	"micro-gym": true,
	"ladder":    true,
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

func roundTo(v float64, decimals int) float64 {
	p := math.Pow(10, float64(decimals))
	return math.Round(v*p) / p
}

// applySM2 applies SuperMemo-2 spaced repetition and EMA/MaxCleanBPM updates for a single measure.
func applySM2(songID string, br model.BarTakeResult, prev model.MeasureMastery, exists bool, effectiveBPM float64, now time.Time) model.MeasureMastery {
	acc := clamp01(br.Accuracy)

	m := prev
	if !exists {
		m = model.MeasureMastery{
			SongID:       songID,
			MeasureIndex: br.MeasureIndex,
			EaseFactor:   2.5,
			IntervalDays: 0,
			Repetitions:  0,
			AccuracyEMA:  acc,
			MaxCleanBPM:  0,
		}
	} else if m.EaseFactor < 1.3 {
		m.EaseFactor = 2.5
	}

	var q int
	switch {
	case acc >= 0.95:
		q = 5
	case acc >= 0.88:
		q = 4
	case acc >= 0.75:
		q = 3
	case acc >= 0.60:
		q = 2
	default:
		q = 1
	}

	if q >= 3 {
		m.Repetitions++
		switch m.Repetitions {
		case 1:
			m.IntervalDays = 1
		case 2:
			m.IntervalDays = 6
		default:
			m.IntervalDays = roundTo(m.IntervalDays*m.EaseFactor, 2)
		}
		dq := float64(5 - q)
		ef := m.EaseFactor + (0.1 - dq*(0.08+dq*0.02))
		if ef < 1.3 {
			ef = 1.3
		}
		m.EaseFactor = roundTo(ef, 3)
	} else {
		m.Repetitions = 0
		m.IntervalDays = 1
	}

	if exists {
		m.AccuracyEMA = roundTo(0.65*m.AccuracyEMA+0.35*acc, 4)
	} else {
		m.AccuracyEMA = roundTo(acc, 4)
	}

	if acc >= 0.90 && effectiveBPM > m.MaxCleanBPM {
		m.MaxCleanBPM = roundTo(effectiveBPM, 1)
	}

	m.LastPracticedAt = now.Format(time.RFC3339)
	nextReview := now.Add(time.Duration(m.IntervalDays * float64(24*time.Hour)))
	m.NextReviewAt = nextReview.Format(time.RFC3339)

	return m
}

func (s *Server) handleGetSongMastery(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if _, err := s.Store.GetSong(r.Context(), id); err != nil {
		if errors.Is(err, db.ErrNotFound) {
			writeError(w, http.StatusNotFound, "song not found")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	mastery, err := s.Store.ListMeasureMastery(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	sessions, err := s.Store.ListPracticeSessions(r.Context(), id, 50)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"mastery":  mastery,
		"sessions": sessions,
	})
}

func (s *Server) handleLogPracticeSession(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	song, err := s.Store.GetSong(r.Context(), id)
	if err != nil {
		if errors.Is(err, db.ErrNotFound) {
			writeError(w, http.StatusNotFound, "song not found")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var req practiceLogRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	if req.Mode == "" {
		req.Mode = "listen"
	}
	if !validPracticeModes[req.Mode] {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("invalid mode %q: expected wait, listen, micro-gym, or ladder", req.Mode))
		return
	}
	if req.TempoPct <= 0 {
		req.TempoPct = 100
	}
	if req.BarStart < 0 {
		req.BarStart = 0
	}
	if req.BarEnd < req.BarStart {
		req.BarEnd = req.BarStart
	}
	req.Accuracy = clamp01(req.Accuracy)

	now := time.Now().UTC()

	sess := &model.PracticeSession{
		SongID:         id,
		Mode:           req.Mode,
		BarStart:       req.BarStart,
		BarEnd:         req.BarEnd,
		TempoPct:       req.TempoPct,
		Accuracy:       roundTo(req.Accuracy, 4),
		TimingDriftMs:  roundTo(req.TimingDriftMs, 2),
		SwitchesPerMin: req.SwitchesPerMin,
		CreatedAt:      now.Format(time.RFC3339),
	}
	savedSess, err := s.Store.SavePracticeSession(r.Context(), sess)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	barResults := req.BarResults
	if len(barResults) == 0 && req.BarEnd >= req.BarStart && (req.BarEnd-req.BarStart) < 256 {
		barResults = make([]model.BarTakeResult, 0, req.BarEnd-req.BarStart+1)
		for b := req.BarStart; b <= req.BarEnd; b++ {
			barResults = append(barResults, model.BarTakeResult{
				MeasureIndex:  b,
				Accuracy:      req.Accuracy,
				TimingDriftMs: req.TimingDriftMs,
				PitchAccuracy: req.Accuracy,
			})
		}
	}

	existingList, err := s.Store.ListMeasureMastery(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	existingMap := make(map[int]model.MeasureMastery, len(existingList))
	for _, m := range existingList {
		existingMap[m.MeasureIndex] = m
	}

	songTempo := song.Tempo
	if songTempo <= 0 {
		songTempo = 100
	}
	effectiveBPM := songTempo * float64(req.TempoPct) / 100.0

	for _, br := range barResults {
		if br.MeasureIndex < 0 {
			continue
		}
		prev, exists := existingMap[br.MeasureIndex]
		updated := applySM2(id, br, prev, exists, effectiveBPM, now)
		if err := s.Store.UpsertMeasureMastery(r.Context(), &updated); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		existingMap[br.MeasureIndex] = updated
	}

	mastery, err := s.Store.ListMeasureMastery(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"session": savedSess,
		"mastery": mastery,
	})
}

func (s *Server) handlePracticeQueue(w http.ResponseWriter, r *http.Request) {
	budget := 15
	if raw := r.URL.Query().Get("minutes"); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			budget = parsed
		}
	}
	if budget > 180 {
		budget = 180
	}

	songs, err := s.Store.ListSongs(r.Context(), "")
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	allMastery, err := s.Store.ListAllMeasureMastery(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	masteryBySong := make(map[string][]model.MeasureMastery, len(songs))
	for _, m := range allMastery {
		masteryBySong[m.SongID] = append(masteryBySong[m.SongID], m)
	}

	now := time.Now().UTC()
	var candidates []model.PracticeQueueItem
	var fallbackMaintenance []model.PracticeQueueItem

	for _, song := range songs {
		ms := masteryBySong[song.ID]
		if len(ms) == 0 {
			candidates = append(candidates, model.PracticeQueueItem{
				SongID:            song.ID,
				SongTitle:         song.Title,
				Artist:            song.Artist,
				BarStart:          0,
				BarEnd:            3,
				Reason:            "Unpracticed song — Bars 1–4 warmup",
				SuggestedMinutes:  4,
				SuggestedTempoPct: 80,
				Priority:          15.0,
				AccuracyEMA:       0,
				DueNow:            true,
			})
			continue
		}

		sort.Slice(ms, func(i, j int) bool {
			return ms[i].MeasureIndex < ms[j].MeasureIndex
		})

		type scoredMeasure struct {
			m           model.MeasureMastery
			dueNow      bool
			overdueDays float64
		}

		var trouble []scoredMeasure
		for _, m := range ms {
			dueNow := false
			overdueDays := 0.0
			if t, err := time.Parse(time.RFC3339, m.NextReviewAt); err == nil {
				if !t.After(now) {
					dueNow = true
					overdueDays = now.Sub(t).Hours() / 24.0
				}
			}
			if dueNow || m.AccuracyEMA < 0.85 {
				trouble = append(trouble, scoredMeasure{
					m:           m,
					dueNow:      dueNow,
					overdueDays: overdueDays,
				})
			}
		}

		if len(trouble) > 0 {
			// Group contiguous weak/overdue measures into max 4-bar trouble windows.
			i := 0
			for i < len(trouble) {
				startIdx := trouble[i].m.MeasureIndex
				endIdx := startIdx
				group := []scoredMeasure{trouble[i]}
				i++
				for i < len(trouble) {
					nextIdx := trouble[i].m.MeasureIndex
					if nextIdx <= endIdx+1 && (nextIdx-startIdx) < 4 {
						endIdx = nextIdx
						group = append(group, trouble[i])
						i++
					} else {
						break
					}
				}

				var sumAcc float64
				var maxOverdue float64
				anyDue := false
				for _, g := range group {
					sumAcc += g.m.AccuracyEMA
					if g.dueNow {
						anyDue = true
						if g.overdueDays > maxOverdue {
							maxOverdue = g.overdueDays
						}
					}
				}
				avgAcc := sumAcc / float64(len(group))

				priority := (1.0 - avgAcc) * 100.0
				if anyDue {
					priority += 40.0 + math.Min(maxOverdue*5.0, 30.0)
				}
				if avgAcc < 0.85 {
					priority += 25.0
				}

				suggestedTempo := 95
				suggestedMins := 3
				if avgAcc < 0.70 {
					suggestedTempo = 75
					suggestedMins = 5
				} else if avgAcc < 0.85 {
					suggestedTempo = 85
					suggestedMins = 4
				}

				var reason string
				switch {
				case anyDue && avgAcc < 0.85:
					reason = fmt.Sprintf("Overdue & low accuracy (%.0f%%) on Bars %d–%d", avgAcc*100, startIdx+1, endIdx+1)
				case anyDue:
					reason = fmt.Sprintf("SM-2 review due on Bars %d–%d (%.0f%% accuracy)", startIdx+1, endIdx+1, avgAcc*100)
				default:
					reason = fmt.Sprintf("Weak accuracy (%.0f%%) on Bars %d–%d — micro-loop recommended", avgAcc*100, startIdx+1, endIdx+1)
				}

				candidates = append(candidates, model.PracticeQueueItem{
					SongID:            song.ID,
					SongTitle:         song.Title,
					Artist:            song.Artist,
					BarStart:          startIdx,
					BarEnd:            endIdx,
					Reason:            reason,
					SuggestedMinutes:  suggestedMins,
					SuggestedTempoPct: suggestedTempo,
					Priority:          roundTo(priority, 2),
					AccuracyEMA:       roundTo(avgAcc, 4),
					DueNow:            anyDue,
				})
			}
		} else {
			// Song has mastery records and none are weak/overdue; prepare a low-priority maintenance window.
			endIdx := ms[0].MeasureIndex
			var sumAcc float64
			count := 0
			for _, m := range ms {
				if m.MeasureIndex-ms[0].MeasureIndex < 4 {
					endIdx = m.MeasureIndex
					sumAcc += m.AccuracyEMA
					count++
				} else {
					break
				}
			}
			avgAcc := sumAcc / float64(count)
			fallbackMaintenance = append(fallbackMaintenance, model.PracticeQueueItem{
				SongID:            song.ID,
				SongTitle:         song.Title,
				Artist:            song.Artist,
				BarStart:          ms[0].MeasureIndex,
				BarEnd:            endIdx,
				Reason:            fmt.Sprintf("Maintenance run-through on Bars %d–%d (%.0f%% accuracy)", ms[0].MeasureIndex+1, endIdx+1, avgAcc*100),
				SuggestedMinutes:  3,
				SuggestedTempoPct: 100,
				Priority:          roundTo(5.0+(1.0-avgAcc)*10.0, 2),
				AccuracyEMA:       roundTo(avgAcc, 4),
				DueNow:            false,
			})
		}
	}

	if len(candidates) == 0 && len(fallbackMaintenance) > 0 {
		candidates = append(candidates, fallbackMaintenance...)
	}

	sort.Slice(candidates, func(i, j int) bool {
		if candidates[i].Priority != candidates[j].Priority {
			return candidates[i].Priority > candidates[j].Priority
		}
		if candidates[i].DueNow != candidates[j].DueNow {
			return candidates[i].DueNow
		}
		if candidates[i].AccuracyEMA != candidates[j].AccuracyEMA {
			return candidates[i].AccuracyEMA < candidates[j].AccuracyEMA
		}
		if candidates[i].SongID != candidates[j].SongID {
			return candidates[i].SongID < candidates[j].SongID
		}
		return candidates[i].BarStart < candidates[j].BarStart
	})

	selected := []model.PracticeQueueItem{}
	totalMinutes := 0
	for _, item := range candidates {
		if totalMinutes+item.SuggestedMinutes <= budget {
			selected = append(selected, item)
			totalMinutes += item.SuggestedMinutes
		} else if len(selected) == 0 {
			item.SuggestedMinutes = budget
			selected = append(selected, item)
			totalMinutes = budget
			break
		}
		if totalMinutes >= budget {
			break
		}
	}

	writeJSON(w, http.StatusOK, model.PracticeQueueResponse{
		TotalMinutes: totalMinutes,
		Items:        selected,
	})
}
