package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
	"github.com/quiver-hq/quiver-guitar/internal/pdfomr"
)

func (s *Server) handleListSongbooks(w http.ResponseWriter, r *http.Request) {
	books, err := s.Store.ListSongbooks(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list songbooks: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, books)
}

func (s *Server) handleUploadSongbook(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireSaaSAuth(w, r); !ok {
		return
	}
	// Keep up to 32 MB in RAM and spill larger PDFs (e.g. 200+ MB scanned songbooks) to temp files.
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		writeError(w, http.StatusBadRequest, "failed to parse multipart form: "+err.Error())
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "missing 'file' upload field")
		return
	}
	defer file.Close()

	ext := strings.ToLower(filepath.Ext(header.Filename))
	if ext != ".pdf" {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("unsupported songbook format %q (expected .pdf)", ext))
		return
	}

	head := make([]byte, 1024)
	n, _ := io.ReadFull(file, head)
	if _, err := file.Seek(0, io.SeekStart); err != nil || !isPDF(head[:n]) {
		writeError(w, http.StatusBadRequest, notPDFMessage)
		return
	}

	s.saveSongbook(w, r, filepath.Base(header.Filename), func(dest string) error {
		out, err := os.Create(dest)
		if err != nil {
			return err
		}
		if _, err := io.Copy(out, io.LimitReader(file, maxSongbookBytes)); err != nil {
			_ = out.Close()
			return err
		}
		return out.Close()
	})
}

// saveSongbook records a PDF as a songbook. place puts the file at the path it's given.
func (s *Server) saveSongbook(w http.ResponseWriter, r *http.Request, baseName string, place func(dest string) error) {
	// Reuse existing songbook ID if re-uploading the same filename so all previously
	// imported songs immediately point to the refreshed, complete PDF.
	bookID := uuid.NewString()
	if existingBooks, listErr := s.Store.ListSongbooks(r.Context()); listErr == nil {
		for _, existing := range existingBooks {
			if strings.EqualFold(existing.Filename, baseName) {
				bookID = existing.ID
				break
			}
		}
	}

	bookDir := filepath.Join(s.DataDir, "songbooks", bookID)
	if err := os.MkdirAll(bookDir, 0o755); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to prepare songbook directory")
		return
	}

	pdfPath := filepath.Join(bookDir, "source.pdf")
	if err := place(pdfPath); err != nil {
		log.Printf("songbook: %v", err)
		writeError(w, http.StatusInternalServerError, "failed to save songbook file")
		return
	}

	pageCount := pdfomr.DetectPageCount(pdfPath)
	apiKey, modelName := s.resolveGeminiConfig(r.Context())
	startedAt := time.Now()
	toc, usage := pdfomr.ExtractTOC(pdfPath, baseName, pageCount, apiKey, modelName)
	if usage != nil {
		if _, err := s.Store.SaveTranscriptionRun(r.Context(), &model.TranscriptionRun{
			SongID:           bookID,
			Model:            usage.Model,
			Status:           "contents",
			PagesProcessed:   usage.PagesProcessed,
			InputTokens:      usage.InputTokens,
			OutputTokens:     usage.OutputTokens,
			TotalTokens:      usage.TotalTokens,
			EstimatedCostUSD: usage.EstimatedCostUSD,
			DurationMs:       time.Since(startedAt).Milliseconds(),
		}); err != nil {
			log.Printf("songbook contents usage: %v", err)
		}
	}

	// If local Pop Standards TOC was detected on a placeholder/small test PDF, ensure pageCount covers it.
	for _, entry := range toc {
		if entry.EndPage > pageCount {
			pageCount = entry.EndPage
		}
	}

	title := deriveSongbookTitle(baseName)
	sb := &model.Songbook{
		ID:        bookID,
		Filename:  baseName,
		Title:     title,
		PageCount: pageCount,
		TOC:       toc,
	}

	saved, err := s.Store.SaveSongbook(r.Context(), sb)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save songbook: "+err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, saved)
}

func (s *Server) handleUpdateSongbookTOC(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireSaaSAuth(w, r); !ok {
		return
	}
	id := r.PathValue("id")
	sb, err := s.Store.GetSongbook(r.Context(), id)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "songbook not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load songbook: "+err.Error())
		return
	}

	raw, err := io.ReadAll(io.LimitReader(r.Body, 4<<20))
	if err != nil {
		writeError(w, http.StatusBadRequest, "failed to read request body")
		return
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		writeError(w, http.StatusBadRequest, "empty request body")
		return
	}

	if trimmed[0] == '[' {
		var entries []model.SongbookTOCEntry
		if err := json.Unmarshal(trimmed, &entries); err != nil {
			writeError(w, http.StatusBadRequest, "invalid toc array: "+err.Error())
			return
		}
		sb.TOC = entries
	} else {
		var body struct {
			Title string                   `json:"title,omitempty"`
			TOC   []model.SongbookTOCEntry `json:"toc"`
		}
		if err := json.Unmarshal(trimmed, &body); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json payload: "+err.Error())
			return
		}
		if body.Title != "" {
			sb.Title = body.Title
		}
		if body.TOC != nil {
			sb.TOC = body.TOC
		}
	}

	saved, err := s.Store.SaveSongbook(r.Context(), sb)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save songbook toc: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, saved)
}

func (s *Server) handleSplitSongbook(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireSaaSAuth(w, r); !ok {
		return
	}
	id := r.PathValue("id")
	sb, err := s.Store.GetSongbook(r.Context(), id)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "songbook not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load songbook: "+err.Error())
		return
	}
	if len(sb.TOC) == 0 {
		writeError(w, http.StatusBadRequest, "songbook has no TOC entries")
		return
	}

	var req struct {
		EntryIndex int   `json:"entryIndex"`
		Transcribe *bool `json:"transcribe,omitempty"`
	}
	if r.Body != nil {
		raw, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if len(bytes.TrimSpace(raw)) > 0 {
			if err := json.Unmarshal(raw, &req); err != nil {
				writeError(w, http.StatusBadRequest, "invalid split request: "+err.Error())
				return
			}
		}
	}
	if req.EntryIndex < 0 || req.EntryIndex >= len(sb.TOC) {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("entryIndex %d out of range [0..%d]", req.EntryIndex, len(sb.TOC)-1))
		return
	}

	entry := sb.TOC[req.EntryIndex]
	tuningID := entry.TuningID
	if tuningID == "" {
		tuningID = "e-standard"
	}
	tuning, ok := model.StandardTunings[tuningID]
	if !ok {
		tuning = model.StandardTunings["e-standard"]
	}
	keySignature := strings.TrimSpace(entry.KeySignature)
	if keySignature == "" {
		keySignature = "C"
	}
	tempo := entry.Tempo
	if tempo <= 0 {
		tempo = 92
	}

	// Reuse existing song with matching (title, artist) so re-importing never creates duplicates.
	songID := uuid.NewString()
	var existingSong *model.SongAST
	if allSongs, listErr := s.Store.ListSongs(r.Context(), ""); listErr == nil {
		targetKey := songDedupeKey(entry.Title, entry.Artist)
		for _, sum := range allSongs {
			if !sum.PublicDomain && songDedupeKey(sum.Title, sum.Artist) == targetKey {
				if loaded, getErr := s.Store.GetSong(r.Context(), sum.ID); getErr == nil && loaded != nil {
					if existingSong == nil || isBetterDuplicate(loaded, existingSong) {
						existingSong = loaded
					}
				}
			}
		}
	}
	if existingSong != nil {
		songID = existingSong.ID
	}
	shouldTranscribe := req.Transcribe == nil || *req.Transcribe
	stripsDir := filepath.Join(s.DataDir, "strips")
	if err := os.MkdirAll(stripsDir, 0o755); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to prepare strips directory")
		return
	}

	pdfPath := filepath.Join(s.DataDir, "songbooks", sb.ID, "source.pdf")
	pagesDir := filepath.Join(s.DataDir, "songbooks", sb.ID, fmt.Sprintf("entry_%d_pages", req.EntryIndex))

	focusedPageCount := entry.EndPage - entry.StartPage + 1
	if focusedPageCount < 1 {
		focusedPageCount = 1
	}
	focusedFilename := fmt.Sprintf("%s-pp%d-%d.pdf", songFileSlug(entry.Title), entry.StartPage, entry.EndPage)
	focusedPath := filepath.Join(s.DataDir, "uploads", songID, focusedFilename)
	hasFocusedPDF := false
	if err := pdfomr.SplitPDFPages(pdfPath, entry.StartPage, entry.EndPage, focusedPath); err == nil {
		hasFocusedPDF = true
	}

	type rawStrip struct {
		pageNum  int
		filename string
	}
	var generatedStrips []rawStrip

	// Try real Poppler rendering + ink-density system strip slicing first.
	renderSrc := pdfPath
	renderStart := entry.StartPage
	renderEnd := entry.EndPage
	if hasFocusedPDF {
		renderSrc = focusedPath
		renderStart = 1
		renderEnd = focusedPageCount
	}
	// Slow on the mounted bucket, and nothing reads the strips until the song is transcribed.
	var renderedPages []string
	if shouldTranscribe {
		renderedPages, _ = pdfomr.RenderPagesToPNG(renderSrc, renderStart, renderEnd, pagesDir)
	}
	if len(renderedPages) > 0 {
		for pIdx, pagePNG := range renderedPages {
			pageNum := renderStart + pIdx
			prefix := fmt.Sprintf("%s_p%03d", stripPrefix(songID), pageNum)
			sliced, sliceErr := pdfomr.SlicePageIntoSystemStrips(pagePNG, stripsDir, prefix)
			if sliceErr == nil {
				for _, sp := range sliced {
					generatedStrips = append(generatedStrips, rawStrip{
						pageNum:  pageNum,
						filename: filepath.Base(sp),
					})
				}
			}
		}
	}

	// Clean fallback: generate deterministic reference strips if pdftoppm is unavailable or PDF had no extractable systems.
	if shouldTranscribe && len(generatedStrips) == 0 {
		numStrips := 3
		for i := 0; i < numStrips; i++ {
			barStart := i * 4
			barEnd := barStart + 3
			pageNum := entry.StartPage + i/2
			if hasFocusedPDF {
				pageNum = 1 + i/2
			}
			if pageNum < 1 {
				pageNum = 1
			}
			fname := fmt.Sprintf("%s_ref_%02d.png", stripPrefix(songID), i+1)
			outPath := filepath.Join(stripsDir, fname)
			if err := pdfomr.GenerateSyntheticStripPNG(outPath, entry.Title, barStart, barEnd); err != nil {
				writeError(w, http.StatusInternalServerError, "failed to generate reference strip: "+err.Error())
				return
			}
			generatedStrips = append(generatedStrips, rawStrip{
				pageNum:  pageNum,
				filename: fname,
			})
		}
	}

	// Save real cropped system strips (without fabricating fake placeholder notes).
	savedStrips := make([]model.PdfStrip, 0, len(generatedStrips))

	for idx, gs := range generatedStrips {
		mStart := idx * 4
		mEnd := mStart + 3
		st := &model.PdfStrip{
			SongID:       songID,
			MeasureStart: mStart,
			MeasureEnd:   mEnd,
			PageNum:      gs.pageNum,
			ImageURL:     "/api/strips/" + gs.filename,
			Confidence:   0,
			Status:       "amber",
			Mismatches:   []model.OmrMismatch{},
		}
		savedStrip, err := s.Store.SavePdfStrip(r.Context(), st)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to save pdf strip: "+err.Error())
			return
		}
		savedStrips = append(savedStrips, *savedStrip)
	}

	artist := entry.Artist
	if artist == "" {
		artist = "Unknown Artist"
	}

	sourceDoc := &model.SourceDocument{
		Kind:      "pdf",
		Filename:  sb.Filename,
		URL:       "/api/songs/" + songID + "/source",
		StartPage: entry.StartPage,
		EndPage:   entry.EndPage,
		PageCount: sb.PageCount,
		BookID:    sb.ID,
	}
	if hasFocusedPDF {
		sourceDoc = &model.SourceDocument{
			Kind:      "pdf",
			Filename:  focusedFilename,
			URL:       "/api/songs/" + songID + "/source",
			StartPage: 1,
			EndPage:   focusedPageCount,
			PageCount: focusedPageCount,
			BookID:    sb.ID,
		}
	}

	// Attempt real Vision OMR transcription if an API key is configured for the active provider.
	provider, apiKey, modelName := s.resolveActiveOMRConfig(r.Context())
	transcribed := false
	warning := ""
	var omrSong *model.SongAST
	if apiKey != "" && shouldTranscribe {
		targetPDF := pdfPath
		if hasFocusedPDF {
			targetPDF = focusedPath
		}
		var omrErr error
		omrSong, omrErr = pdfomr.TranscribePDFWithProviderWithProgress(r.Context(), provider, apiKey, modelName, targetPDF, entry, nil)
		if omrErr == nil && omrSong != nil {
			transcribed = true
		} else if omrErr != nil {
			warning = fmt.Sprintf("%s Vision OMR failed; saved draft score instead: %s", provider, omrErr.Error())
		}
	}

	song := &model.SongAST{
		ID:             songID,
		Title:          entry.Title,
		Artist:         artist,
		Source:         fmt.Sprintf("songbook:%s (pp. %d-%d)", sb.Filename, entry.StartPage, entry.EndPage),
		SourceDocument: sourceDoc,
		Tempo:          tempo,
		TimeSignature:  model.TimeSignature{Numerator: 4, Denominator: 4},
		KeySignature:   keySignature,
		Tuning:         tuning,
		Capo:           entry.Capo,
		Sections:       []model.Section{},
	}
	if omrSong != nil {
		song.Tempo = omrSong.Tempo
		song.TimeSignature = omrSong.TimeSignature
		song.KeySignature = omrSong.KeySignature
		song.Tuning = omrSong.Tuning
		song.Capo = omrSong.Capo
		song.Sections = omrSong.Sections
		song.TranscriptionUsage = omrSong.TranscriptionUsage
	} else if existingSong != nil {
		song.CreatedAt = existingSong.CreatedAt
		song.VoicingOverrides = existingSong.VoicingOverrides
		if len(existingSong.Sections) > 0 {
			song.Sections = existingSong.Sections
			song.TimeSignature = existingSong.TimeSignature
			song.TranscriptionUsage = existingSong.TranscriptionUsage
		}
	}

	savedSong, err := s.Store.SaveSong(r.Context(), song)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save split song: "+err.Error())
		return
	}

	resp := map[string]any{
		"song":        savedSong,
		"strips":      savedStrips,
		"transcribed": transcribed,
	}
	if savedSong.TranscriptionUsage != nil {
		resp["usage"] = savedSong.TranscriptionUsage
	}
	if warning != "" {
		resp["warning"] = warning
	}
	writeJSON(w, http.StatusCreated, resp)
}

const progressWait = 20 * time.Second

func isTranscriptionRunning(status string) bool {
	return status == "rendering" || status == "slicing" || status == "transcribing" || status == "saving"
}

func (s *Server) setTranscribeProgress(songID, songTitle string, p pdfomr.OMRProgress) {
	p.SongID = songID
	if songTitle != "" {
		p.SongTitle = songTitle
	}
	s.transcribeMu.Lock()
	if s.transcribeProgress == nil {
		s.transcribeProgress = make(map[string]pdfomr.OMRProgress)
	}
	s.transcribeProgress[songID] = p
	s.transcribeMu.Unlock()
}

func (s *Server) handleGetTranscribeProgress(w http.ResponseWriter, r *http.Request) {
	songID := r.PathValue("id")
	read := func() (pdfomr.OMRProgress, bool) {
		s.transcribeMu.RLock()
		defer s.transcribeMu.RUnlock()
		p, ok := s.transcribeProgress[songID]
		return p, ok
	}
	p, ok := read()

	// Cloud Run only gives the job CPU while a request is open, so ?wait=1 holds this one
	// until something changes.
	if r.URL.Query().Get("wait") == "1" {
		first := p
		for deadline := time.Now().Add(progressWait); ok && p == first && isTranscriptionRunning(p.Status) && time.Now().Before(deadline); {
			select {
			case <-r.Context().Done():
				return
			case <-time.After(250 * time.Millisecond):
			}
			p, ok = read()
		}
	}
	if !ok {
		writeJSON(w, http.StatusOK, pdfomr.OMRProgress{SongID: songID, Status: "idle"})
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *Server) handleListSongTranscriptions(w http.ResponseWriter, r *http.Request) {
	songID := r.PathValue("id")
	runs, err := s.Store.ListTranscriptionRuns(r.Context(), songID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load transcription history: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, runs)
}

func (s *Server) handleEstimateTranscription(w http.ResponseWriter, r *http.Request) {
	modelName := strings.TrimSpace(r.URL.Query().Get("model"))
	if modelName == "" {
		writeError(w, http.StatusBadRequest, "model is required")
		return
	}
	pages, inputTokens, outputTokens, err := s.Store.ModelUsage(r.Context(), modelName)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load past usage: "+err.Error())
		return
	}
	cost, measured := pdfomr.EstimatePageCostUSD(modelName, pages, inputTokens, outputTokens)
	writeJSON(w, http.StatusOK, map[string]any{"costPerPageUsd": cost, "measured": measured})
}

func (s *Server) handleTranscriptionSpend(w http.ResponseWriter, r *http.Request) {
	songs, contents, err := s.Store.TranscriptionSpend(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to add up spending: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]float64{"songsUsd": songs, "contentsUsd": contents})
}

func (s *Server) handleListActiveTranscriptions(w http.ResponseWriter, r *http.Request) {
	s.transcribeMu.RLock()
	out := make([]pdfomr.OMRProgress, 0, len(s.transcribeProgress))
	for _, p := range s.transcribeProgress {
		if isTranscriptionRunning(p.Status) {
			out = append(out, p)
		}
	}
	s.transcribeMu.RUnlock()
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleTranscribeSong(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireSaaSAuth(w, r); !ok {
		return
	}
	songID := r.PathValue("id")
	song, err := s.Store.GetSong(r.Context(), songID)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "song not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load song: "+err.Error())
		return
	}

	provider, apiKey, modelName := s.resolveActiveOMRConfig(r.Context())
	if apiKey == "" {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("%s API key is not configured. Save a key via PUT /api/settings.", provider))
		return
	}

	info, filePath, found := s.resolveSongSource(r.Context(), song)
	if !found || filePath == "" || info.Kind != "pdf" {
		writeError(w, http.StatusBadRequest, "no PDF source file available for this song")
		return
	}

	isAsync := r.URL.Query().Get("async") == "1" || r.URL.Query().Get("async") == "true"
	var ask struct {
		Note  string `json:"note"`
		Fresh bool   `json:"fresh"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&ask); err != nil && !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error())
		return
	}
	if note := []rune(strings.TrimSpace(ask.Note)); len(note) > maxTranscriptionNote {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("Keep the note under %d characters.", maxTranscriptionNote))
		return
	}

	// Deduplicate if already running for this song.
	s.transcribeMu.RLock()
	existing, hasExisting := s.transcribeProgress[songID]
	s.transcribeMu.RUnlock()
	if hasExisting && isTranscriptionRunning(existing.Status) {
		if isAsync {
			writeJSON(w, http.StatusAccepted, map[string]any{
				"status":   "running",
				"progress": existing,
			})
			return
		}
	}

	entry := model.SongbookTOCEntry{
		Title:        song.Title,
		Artist:       song.Artist,
		StartPage:    info.StartPage,
		EndPage:      info.EndPage,
		KeySignature: song.KeySignature,
		Tempo:        song.Tempo,
		TuningID:     song.Tuning.ID,
		Capo:         song.Capo,
		Note:         ask.Note,
	}
	if ask.Fresh {
		if err := s.Store.ClearTranscribedLines(r.Context(), songID); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to start over: "+err.Error())
			return
		}
	}

	startedAt := time.Now()
	initialProgress := pdfomr.OMRProgress{
		SongID:     songID,
		SongTitle:  song.Title,
		Status:     "rendering",
		StageLabel: "Preparing PDF...",
		Percent:    2,
		Model:      modelName,
		StartedAt:  startedAt.UTC().Format(time.RFC3339),
	}
	s.setTranscribeProgress(songID, song.Title, initialProgress)

	runJob := func(readCtx context.Context) (*model.SongAST, int, error) {
		// Stopping a run stops the reading. What it leaves behind still has to be saved.
		jobCtx := context.WithoutCancel(readCtx)
		var last pdfomr.OMRProgress
		transcribed, trErr := pdfomr.ResumeTranscription(
			readCtx,
			provider,
			apiKey,
			modelName,
			filePath,
			entry,
			songLines{store: s.Store, songID: songID},
			func(p pdfomr.OMRProgress) {
				p.StartedAt = initialProgress.StartedAt
				if p.Lines != "" {
					last = p
				}
				s.setTranscribeProgress(songID, song.Title, p)
			},
		)
		if trErr != nil {
			log.Printf("transcription: %s: %v", modelName, trErr)
			last.Status, last.StageLabel, last.Error = "error", "Transcription failed", transcriptionProblem(trErr)
			problem := last.Error
			if errors.Is(context.Cause(readCtx), errStoppedByPlayer) {
				last.Status, last.StageLabel, last.Error, problem = "stopped", "Stopped", "", "You stopped it."
			}
			failed := &model.TranscriptionRun{
				SongID:         songID,
				Model:          modelName,
				Status:         "error",
				PagesProcessed: info.PageCount,
				DurationMs:     time.Since(startedAt).Milliseconds(),
				ErrorMessage:   problem,
			}
			var charged *pdfomr.FailedRunError
			if errors.As(trErr, &charged) {
				failed.InputTokens = charged.Usage.InputTokens
				failed.OutputTokens = charged.Usage.OutputTokens
				failed.TotalTokens = charged.Usage.TotalTokens
				failed.EstimatedCostUSD = charged.Usage.EstimatedCostUSD
			}
			_, _ = s.Store.SaveTranscriptionRun(jobCtx, failed)
			last.Model = modelName
			last.RetryAt = ""
			s.setTranscribeProgress(songID, song.Title, last)
			return nil, 0, trErr
		}

		// Reload latest song row before saving so concurrent edits aren't clobbered.
		latest, loadErr := s.Store.GetSong(jobCtx, songID)
		if loadErr != nil {
			latest = song
		}
		latest.Tempo = transcribed.Tempo
		latest.TimeSignature = transcribed.TimeSignature
		latest.KeySignature = transcribed.KeySignature
		latest.Tuning = transcribed.Tuning
		latest.Capo = transcribed.Capo
		latest.Sections = transcribed.Sections
		latest.TranscriptionUsage = transcribed.TranscriptionUsage

		if latest.SourceDocument == nil && info.Available {
			latest.SourceDocument = &model.SourceDocument{
				Kind:      info.Kind,
				Filename:  info.Filename,
				URL:       "/api/songs/" + latest.ID + "/source",
				StartPage: info.StartPage,
				EndPage:   info.EndPage,
				PageCount: info.PageCount,
				BookID:    info.BookID,
			}
		}

		saved, saveErr := s.Store.SaveSong(jobCtx, latest)
		if saveErr != nil {
			_, _ = s.Store.SaveTranscriptionRun(jobCtx, &model.TranscriptionRun{
				SongID:         songID,
				Model:          modelName,
				Status:         "error",
				PagesProcessed: info.PageCount,
				DurationMs:     time.Since(startedAt).Milliseconds(),
				ErrorMessage:   saveErr.Error(),
			})
			s.setTranscribeProgress(songID, song.Title, pdfomr.OMRProgress{
				Status:     "error",
				StageLabel: "Failed to save score",
				Model:      modelName,
				Error:      saveErr.Error(),
			})
			return nil, 0, saveErr
		}

		measureCount := 0
		for _, sec := range saved.Sections {
			measureCount += len(sec.Measures)
		}

		var inTok, outTok, tokensDone, pagesDone int
		var costDone float64
		if saved.TranscriptionUsage != nil {
			inTok = saved.TranscriptionUsage.InputTokens
			outTok = saved.TranscriptionUsage.OutputTokens
			tokensDone = saved.TranscriptionUsage.TotalTokens
			costDone = saved.TranscriptionUsage.EstimatedCostUSD
			pagesDone = saved.TranscriptionUsage.PagesProcessed
		}
		_, _ = s.Store.SaveTranscriptionRun(jobCtx, &model.TranscriptionRun{
			SongID:           songID,
			Model:            modelName,
			Status:           "completed",
			PagesProcessed:   pagesDone,
			MeasureCount:     measureCount,
			InputTokens:      inTok,
			OutputTokens:     outTok,
			TotalTokens:      tokensDone,
			EstimatedCostUSD: costDone,
			DurationMs:       time.Since(startedAt).Milliseconds(),
		})
		if err := s.Store.ClearTranscribedLines(jobCtx, songID); err != nil {
			log.Printf("transcription: clear kept lines: %v", err)
		}
		s.setTranscribeProgress(songID, saved.Title, pdfomr.OMRProgress{
			Lines:        last.Lines,
			TotalStrips:  last.TotalStrips,
			Status:       "done",
			StageLabel:   "Transcription complete",
			Percent:      100,
			MeasureCount: measureCount,
			Model:        modelName,
			TokensSoFar:  tokensDone,
			CostSoFarUSD: costDone,
		})
		return saved, measureCount, nil
	}

	jobCtx, finish := s.beginTranscription(songID)
	if isAsync {
		// Run with detached background context so page refreshes or navigation never cancel the job.
		go func() {
			defer finish()
			_, _, _ = runJob(jobCtx)
			if s.persist != nil {
				if err := s.persist(); err != nil {
					log.Printf("saas: vault snapshot after transcription failed: %v", err)
				}
			}
		}()
		writeJSON(w, http.StatusAccepted, map[string]any{
			"status":   "started",
			"progress": initialProgress,
		})
		return
	}

	defer finish()
	saved, measureCount, runErr := runJob(jobCtx)
	if runErr != nil {
		writeError(w, http.StatusBadGateway, fmt.Sprintf("%s transcription failed: %s", provider, runErr.Error()))
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"song":         saved,
		"measureCount": measureCount,
		"usage":        saved.TranscriptionUsage,
	})
}

// transcriptionProblem says what a player can do about a failed run. The cause goes to the log.
func transcriptionProblem(err error) string {
	log.Printf("transcription failed: %v", err)
	var netErr net.Error
	switch text := err.Error(); {
	case errors.As(err, &netErr) && netErr.Timeout():
		return "The AI took too long to answer. Try again, or choose another model."
	case strings.Contains(text, "api status 401"), strings.Contains(text, "api status 403"), strings.Contains(text, "API key not valid"):
		return "Your AI key was refused. Check it in Account."
	case pdfomr.IsModelNotIncluded(err):
		return "Your AI key’s plan doesn’t include this model. Choose another model, or use a key with billing."
	case pdfomr.IsDailyLimit(err):
		if n, ok := pdfomr.FreeDailyAllowance(err); ok {
			return fmt.Sprintf("Your key is on Google’s free plan, which allows %d requests a day for this model. Each line of music takes one. Carry on after midnight Pacific time, choose another model, or use a key with billing.", n)
		}
		return "Your AI key has used up today’s limit. It resets at midnight Pacific time, so try again after that."
	case pdfomr.IsSpendingCap(err):
		return "Google is holding this key back because its project is close to the monthly spending cap. Raise the cap in Google AI Studio, then carry on. The lines already read are kept."
	case strings.Contains(text, "api status 429"):
		return "Your AI key has hit its limit. Wait a while, or choose another provider in Account."
	case strings.Contains(text, "api status 5"):
		return "The AI service is having trouble. Try again in a few minutes."
	}
	return "We couldn’t read this PDF. Try again, or choose another model."
}

func (s *Server) handleListSongStrips(w http.ResponseWriter, r *http.Request) {
	songID := r.PathValue("id")
	if _, err := s.Store.GetSong(r.Context(), songID); errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "song not found")
		return
	} else if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load song: "+err.Error())
		return
	}

	strips, err := s.Store.ListPdfStrips(r.Context(), songID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list pdf strips: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, strips)
}

func (s *Server) handleDemoSongStrips(w http.ResponseWriter, r *http.Request) {
	songID := r.PathValue("id")
	song, err := s.Store.GetSong(r.Context(), songID)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "song not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load song: "+err.Error())
		return
	}

	if err := s.Store.ClearPdfStrips(r.Context(), songID); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to clear old strips: "+err.Error())
		return
	}

	stripsDir := filepath.Join(s.DataDir, "strips")
	if err := os.MkdirAll(stripsDir, 0o755); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to prepare strips directory")
		return
	}

	tuningStrings := song.Tuning.Strings
	if len(tuningStrings) != 6 {
		tuningStrings = model.StandardTunings["e-standard"].Strings
	}

	// Build 3 realistic system review strips:
	// Strip 1: Bars 1-4 (0..3) — verified 97%
	// Strip 2: Bars 5-8 (4..7) — amber mismatch on Bar 6 Beat 2 (measureIndex=5, beatIndex=1)
	// Strip 3: Bars 9-12 (8..11) — verified 94%
	strip1File := fmt.Sprintf("%s_demo_strip_01.png", sanitizeSlug(songID))
	strip2File := fmt.Sprintf("%s_demo_strip_02.png", sanitizeSlug(songID))
	strip3File := fmt.Sprintf("%s_demo_strip_03.png", sanitizeSlug(songID))

	if err := pdfomr.GenerateSyntheticStripPNG(filepath.Join(stripsDir, strip1File), song.Title, 0, 3); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to generate demo strip 1: "+err.Error())
		return
	}
	if err := pdfomr.GenerateSyntheticStripPNG(filepath.Join(stripsDir, strip2File), song.Title, 4, 7); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to generate demo strip 2: "+err.Error())
		return
	}
	if err := pdfomr.GenerateSyntheticStripPNG(filepath.Join(stripsDir, strip3File), song.Title, 8, 11); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to generate demo strip 3: "+err.Error())
		return
	}

	// Cross-validate Strip 2 with an intentional 1-semitone TAB OCR error on Bar 6 Beat 2
	// (String 2, detected TAB fret 3 vs true staff pitch at fret 2 -> SuggestedFret = 2).
	openStr2 := tuningStrings[6-2]
	strip2Candidates := []pdfomr.OmrNoteCandidate{
		{MeasureIndex: 4, BeatIndex: 0, StaffMidi: tuningStrings[6-6] + 0, String: 6, Fret: 0, StaffConfidence: 0.96, TabConfidence: 0.95},
		{MeasureIndex: 4, BeatIndex: 2, StaffMidi: tuningStrings[6-3] + 2, String: 3, Fret: 2, StaffConfidence: 0.95, TabConfidence: 0.94},
		{MeasureIndex: 5, BeatIndex: 0, StaffMidi: tuningStrings[6-4] + 2, String: 4, Fret: 2, StaffConfidence: 0.94, TabConfidence: 0.92},
		// Intentional mismatch on Bar 6 Beat 2 (MeasureIndex: 5, BeatIndex: 1):
		{MeasureIndex: 5, BeatIndex: 1, StaffMidi: openStr2 + 2, String: 2, Fret: 3, StaffConfidence: 0.94, TabConfidence: 0.68},
		{MeasureIndex: 6, BeatIndex: 0, StaffMidi: tuningStrings[6-5] + 2, String: 5, Fret: 2, StaffConfidence: 0.96, TabConfidence: 0.95},
		{MeasureIndex: 7, BeatIndex: 0, StaffMidi: tuningStrings[6-1] + 0, String: 1, Fret: 0, StaffConfidence: 0.95, TabConfidence: 0.94},
	}
	s2Conf, s2Status, s2Mismatches := pdfomr.CrossValidateNotes(strip2Candidates, tuningStrings)

	demoDefs := []*model.PdfStrip{
		{
			SongID:       songID,
			MeasureStart: 0,
			MeasureEnd:   3,
			PageNum:      1,
			ImageURL:     "/api/strips/" + strip1File,
			Confidence:   0.97,
			Status:       "verified",
			Mismatches:   []model.OmrMismatch{},
		},
		{
			SongID:       songID,
			MeasureStart: 4,
			MeasureEnd:   7,
			PageNum:      1,
			ImageURL:     "/api/strips/" + strip2File,
			Confidence:   s2Conf,
			Status:       s2Status,
			Mismatches:   s2Mismatches,
		},
		{
			SongID:       songID,
			MeasureStart: 8,
			MeasureEnd:   11,
			PageNum:      2,
			ImageURL:     "/api/strips/" + strip3File,
			Confidence:   0.94,
			Status:       "verified",
			Mismatches:   []model.OmrMismatch{},
		},
	}

	out := make([]model.PdfStrip, 0, len(demoDefs))
	for _, st := range demoDefs {
		saved, err := s.Store.SavePdfStrip(r.Context(), st)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to save demo strip: "+err.Error())
			return
		}
		out = append(out, *saved)
	}

	writeJSON(w, http.StatusCreated, out)
}

func (s *Server) handleServeStrip(w http.ResponseWriter, r *http.Request) {
	filename := r.PathValue("filename")
	if filename == "" || strings.Contains(filename, "/") || strings.Contains(filename, "\\") || strings.Contains(filename, "..") {
		writeError(w, http.StatusBadRequest, "invalid filename")
		return
	}
	cleanName := filepath.Base(filename)
	if cleanName != filename {
		writeError(w, http.StatusBadRequest, "invalid filename")
		return
	}

	stripsDir := filepath.Join(s.DataDir, "strips")
	fullPath := filepath.Join(stripsDir, cleanName)
	absDir, err := filepath.Abs(stripsDir)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal path error")
		return
	}
	absFile, err := filepath.Abs(fullPath)
	if err != nil || !strings.HasPrefix(absFile, absDir+string(os.PathSeparator)) {
		writeError(w, http.StatusBadRequest, "invalid path")
		return
	}

	f, err := os.Open(absFile)
	if err != nil {
		if os.IsNotExist(err) {
			writeError(w, http.StatusNotFound, "strip image not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to open strip image")
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		writeError(w, http.StatusNotFound, "strip image not found")
		return
	}

	w.Header().Set("Content-Type", "image/png")
	http.ServeContent(w, r, cleanName, stat.ModTime(), f)
}

func deriveSongbookTitle(filename string) string {
	lower := strings.ToLower(filename)
	if strings.Contains(lower, "pop-acoustic") || strings.Contains(lower, "pop_acoustic") {
		return "Pop Standards for Fingerstyle Guitar"
	}
	base := filepath.Base(filename)
	name := strings.TrimSuffix(base, filepath.Ext(base))
	name = strings.NewReplacer("-", " ", "_", " ").Replace(name)
	name = strings.TrimSpace(name)
	if name == "" {
		return "Imported Songbook"
	}
	words := strings.Fields(name)
	for i, w := range words {
		if len(w) > 0 {
			words[i] = strings.ToUpper(w[:1]) + w[1:]
		}
	}
	return strings.Join(words, " ")
}

func sanitizeSlug(s string) string {
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		} else {
			b.WriteRune('_')
		}
	}
	if b.Len() == 0 {
		return "song"
	}
	return b.String()
}

type keyProgression struct {
	chords   []string
	patterns [][2]int
}

func progressionForKey(keySignature string) keyProgression {
	switch strings.TrimSpace(keySignature) {
	case "G":
		return keyProgression{
			chords: []string{"G", "Em", "C", "D"},
			patterns: [][2]int{
				{6, 3}, {4, 0}, {3, 0}, {2, 0},
				{6, 0}, {4, 2}, {3, 0}, {2, 0},
				{5, 3}, {4, 2}, {3, 0}, {2, 1},
				{4, 0}, {3, 2}, {2, 3}, {1, 2},
			},
		}
	case "A":
		return keyProgression{
			chords: []string{"A", "F#m", "D", "E"},
			patterns: [][2]int{
				{5, 0}, {4, 2}, {3, 2}, {2, 2},
				{6, 2}, {4, 4}, {3, 2}, {2, 2},
				{4, 0}, {3, 2}, {2, 3}, {1, 2},
				{6, 0}, {4, 2}, {3, 1}, {2, 0},
			},
		}
	case "Em":
		return keyProgression{
			chords: []string{"Em", "C", "G", "D"},
			patterns: [][2]int{
				{6, 0}, {4, 2}, {3, 0}, {2, 0},
				{5, 3}, {4, 2}, {3, 0}, {2, 1},
				{6, 3}, {4, 0}, {3, 0}, {2, 0},
				{4, 0}, {3, 2}, {2, 3}, {1, 2},
			},
		}
	case "Bm":
		return keyProgression{
			chords: []string{"Bm", "F#7", "A", "E"},
			patterns: [][2]int{
				{5, 2}, {4, 4}, {3, 4}, {2, 3},
				{6, 2}, {4, 2}, {3, 3}, {2, 2},
				{5, 0}, {4, 2}, {3, 2}, {2, 2},
				{6, 0}, {4, 2}, {3, 1}, {2, 0},
			},
		}
	case "Am":
		return keyProgression{
			chords: []string{"Am", "G", "F", "C"},
			patterns: [][2]int{
				{5, 0}, {4, 2}, {3, 2}, {2, 1},
				{6, 3}, {4, 0}, {3, 0}, {2, 0},
				{6, 1}, {4, 3}, {3, 2}, {2, 1},
				{5, 3}, {4, 2}, {3, 0}, {2, 1},
			},
		}
	default:
		return keyProgression{
			chords: []string{"C", "G", "Am", "F"},
			patterns: [][2]int{
				{5, 3}, {4, 2}, {3, 0}, {2, 1},
				{6, 3}, {4, 0}, {3, 0}, {2, 0},
				{5, 0}, {4, 2}, {3, 2}, {2, 1},
				{6, 1}, {4, 3}, {3, 2}, {2, 1},
			},
		}
	}
}

// synthesizeStripOMR builds playable 4/4 fingerstyle measures and matching OMR candidates
// for a 4-bar strip range [mStart..mEnd] using key-appropriate chords.
func synthesizeStripOMR(mStart, mEnd int, keySignature string, tuningStrings []int) ([]model.Measure, []pdfomr.OmrNoteCandidate) {
	if len(tuningStrings) != 6 {
		tuningStrings = model.StandardTunings["e-standard"].Strings
	}
	prog := progressionForKey(keySignature)
	chords := prog.chords
	patterns := prog.patterns

	var measures []model.Measure
	var candidates []pdfomr.OmrNoteCandidate

	for mIdx := mStart; mIdx <= mEnd; mIdx++ {
		chord := chords[mIdx%len(chords)]
		basePat := (mIdx % 4) * 4
		beats := make([]model.Beat, 0, 4)
		for bIdx := 0; bIdx < 4; bIdx++ {
			pair := patterns[basePat+bIdx]
			strNum := pair[0]
			fret := pair[1]
			midi := tuningStrings[6-strNum] + fret

			beats = append(beats, model.Beat{
				Duration: 4,
				Notes: []model.Note{
					{String: strNum, Fret: fret, MIDI: midi},
				},
			})
			candidates = append(candidates, pdfomr.OmrNoteCandidate{
				MeasureIndex:    mIdx,
				BeatIndex:       bIdx,
				StaffMidi:       midi,
				String:          strNum,
				Fret:            fret,
				StaffConfidence: 0.96,
				TabConfidence:   0.95,
			})
		}
		measures = append(measures, model.Measure{
			Index: mIdx,
			Chord: chord,
			Beats: beats,
		})
	}
	return measures, candidates
}

// stripPrefix shortens a song ID for strip filenames. Imported JSON can carry any ID.
func stripPrefix(songID string) string {
	slug := sanitizeSlug(songID)
	if len(slug) > 8 {
		return slug[:8]
	}
	return slug
}
