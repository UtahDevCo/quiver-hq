package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
	"github.com/quiver-hq/quiver-guitar/internal/pdfomr"
)

const (
	// Hosting gives up on a request after a minute.
	rereadLimit      = 55 * time.Second
	maxPrintedCached = 32
)

// songPDF finds the PDF behind a song. It answers the request itself when it can't.
func (s *Server) songPDF(w http.ResponseWriter, r *http.Request) (*model.SongAST, string, bool) {
	if _, ok := s.requireSaaSAuth(w, r); !ok {
		return nil, "", false
	}
	song, err := s.Store.GetSong(r.Context(), r.PathValue("id"))
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "song not found")
		return nil, "", false
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load song: "+err.Error())
		return nil, "", false
	}
	info, path, found := s.resolveSongSource(r.Context(), song)
	if !found || path == "" || info.Kind != "pdf" {
		writeError(w, http.StatusNotFound, "This song has no original PDF.")
		return nil, "", false
	}
	return song, path, true
}

// printedMusic remembers where the bars are, because finding them means rendering every page.
func (s *Server) printedMusic(ctx context.Context, path string) (*pdfomr.PrintedMusic, error) {
	stat, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	key := fmt.Sprintf("%s|%d|%d", path, stat.Size(), stat.ModTime().UnixNano())
	s.printedMu.Lock()
	found := s.printed[key]
	s.printedMu.Unlock()
	if found != nil {
		return found, nil
	}
	music, err := pdfomr.FindPrintedBars(ctx, path)
	if err != nil {
		return nil, err
	}
	s.printedMu.Lock()
	defer s.printedMu.Unlock()
	if s.printed == nil || len(s.printed) >= maxPrintedCached {
		s.printed = map[string]*pdfomr.PrintedMusic{}
	}
	s.printed[key] = music
	return music, nil
}

func (s *Server) handleGetPrintedMusic(w http.ResponseWriter, r *http.Request) {
	_, path, ok := s.songPDF(w, r)
	if !ok {
		return
	}
	music, err := s.printedMusic(r.Context(), path)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to find the bars: "+err.Error())
		return
	}
	provider, _, modelName := s.resolveActiveOMRConfig(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"pages":         music.Pages,
		"bars":          music.Bars,
		"costPerBarUsd": pdfomr.EstimateBarCostUSD(provider, modelName),
	})
}

func (s *Server) handleGetPrintedPage(w http.ResponseWriter, r *http.Request) {
	_, path, ok := s.songPDF(w, r)
	if !ok {
		return
	}
	page, err := strconv.Atoi(r.PathValue("page"))
	if err != nil || page < 1 || page > pdfomr.DetectPageCount(path) {
		writeError(w, http.StatusNotFound, "page not found")
		return
	}
	picture, err := pdfomr.RenderPrintedPage(r.Context(), path, page)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to draw the page: "+err.Error())
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "private, no-store")
	_, _ = w.Write(picture)
}

// handleRereadBar reads one printed bar again and returns it. The song only changes if the player
// keeps the new version.
func (s *Server) handleRereadBar(w http.ResponseWriter, r *http.Request) {
	song, path, ok := s.songPDF(w, r)
	if !ok {
		return
	}
	var ask struct {
		Note   string `json:"note"`
		Harder bool   `json:"harder"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&ask); err != nil && !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error())
		return
	}
	if len([]rune(strings.TrimSpace(ask.Note))) > maxTranscriptionNote {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("Keep the note under %d characters.", maxTranscriptionNote))
		return
	}
	provider, apiKey, modelName := s.resolveActiveOMRConfig(r.Context())
	if apiKey == "" {
		writeError(w, http.StatusBadRequest, "Add an AI key in Account first.")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), rereadLimit)
	defer cancel()
	music, err := s.printedMusic(r.Context(), path)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to find the bars: "+err.Error())
		return
	}
	n, err := strconv.Atoi(r.PathValue("bar"))
	if err != nil || n < 0 || n >= len(music.Bars) {
		writeError(w, http.StatusNotFound, "bar not found")
		return
	}

	startedAt := time.Now()
	measure, usage, readErr := pdfomr.RereadBar(ctx, provider, apiKey, modelName, path, pdfomr.BarQuestion{
		Bar: music.Bars[n], Time: song.TimeSignature, Tuning: song.Tuning, Note: ask.Note, Harder: ask.Harder,
	})
	run := &model.TranscriptionRun{
		SongID:           song.ID,
		Model:            modelName,
		Status:           "completed",
		MeasureCount:     1,
		InputTokens:      usage.InputTokens,
		OutputTokens:     usage.OutputTokens,
		TotalTokens:      usage.TotalTokens,
		EstimatedCostUSD: usage.EstimatedCostUSD,
		DurationMs:       time.Since(startedAt).Milliseconds(),
	}
	// A refusal that cost nothing isn't worth a line in the song's history.
	if usage.TotalTokens > 0 {
		_, _ = s.Store.SaveTranscriptionRun(context.WithoutCancel(ctx), run)
	}
	if errors.Is(readErr, pdfomr.ErrEmptyBar) {
		writeError(w, http.StatusUnprocessableEntity, "Nothing was read in this bar. Check that the picture shows the right one.")
		return
	}
	if readErr != nil {
		writeError(w, http.StatusBadGateway, transcriptionProblem(readErr))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"measure": measure, "costUsd": usage.EstimatedCostUSD})
}
