package api

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
	"github.com/quiver-hq/quiver-guitar/internal/pdfomr"
)

func (s *Server) handleListSongs(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	songs, err := s.Store.ListSongs(r.Context(), q)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, songs)
}

func (s *Server) handleGetSong(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	song, err := s.Store.GetSong(r.Context(), id)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "song not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, song)
}

func (s *Server) handleCreateSong(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireSaaSAuth(w, r); !ok {
		return
	}
	ct := strings.ToLower(r.Header.Get("Content-Type"))

	var song *model.SongAST
	var err error

	switch {
	case strings.HasPrefix(ct, "multipart/form-data"):
		song, err = s.parseMultipartSongUpload(r)
	case strings.HasPrefix(ct, "application/xml"), strings.HasPrefix(ct, "text/xml"):
		raw, readErr := io.ReadAll(io.LimitReader(r.Body, 20<<20))
		if readErr != nil {
			writeError(w, http.StatusBadRequest, "failed to read XML body")
			return
		}
		song, err = parseMusicXML(raw, "Imported MusicXML")
	default:
		var parsed model.SongAST
		if decErr := json.NewDecoder(io.LimitReader(r.Body, 20<<20)).Decode(&parsed); decErr != nil {
			writeError(w, http.StatusBadRequest, "invalid JSON payload: "+decErr.Error())
			return
		}
		song = &parsed
	}

	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	if strings.TrimSpace(song.Title) == "" {
		writeError(w, http.StatusBadRequest, "song title is required")
		return
	}
	if song.Tempo <= 0 {
		song.Tempo = 120
	}
	if song.TimeSignature.Numerator == 0 {
		song.TimeSignature = model.TimeSignature{Numerator: 4, Denominator: 4}
	}
	if len(song.Tuning.Strings) == 0 {
		song.Tuning = model.StandardTunings["e-standard"]
	}

	saved, err := s.Store.SaveSong(r.Context(), song)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, saved)
}

func (s *Server) handleUpdateSong(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireSaaSAuth(w, r); !ok {
		return
	}
	id := r.PathValue("id")
	existing, err := s.Store.GetSong(r.Context(), id)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "song not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var updated model.SongAST
	if err := json.NewDecoder(io.LimitReader(r.Body, 20<<20)).Decode(&updated); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error())
		return
	}
	updated.ID = id
	if updated.CreatedAt == "" {
		updated.CreatedAt = existing.CreatedAt
	}
	if strings.TrimSpace(updated.Title) == "" {
		writeError(w, http.StatusBadRequest, "song title is required")
		return
	}

	saved, err := s.Store.SaveSong(r.Context(), &updated)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, saved)
}

func (s *Server) handleDeleteSong(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireSaaSAuth(w, r); !ok {
		return
	}
	id := r.PathValue("id")
	err := s.Store.DeleteSong(r.Context(), id)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "song not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func songDedupeKey(title, artist string) string {
	return strings.ToLower(strings.TrimSpace(title)) + "|" + strings.ToLower(strings.TrimSpace(artist))
}

func scoreSongForDedupe(song *model.SongAST) (int, int, int, string) {
	measures := 0
	for _, sec := range song.Sections {
		measures += len(sec.Measures)
	}
	hasTranscription := 0
	if song.TranscriptionUsage != nil {
		hasTranscription = 1
	}
	hasSource := 0
	if song.SourceDocument != nil {
		hasSource = 1
	}
	return hasTranscription, measures, hasSource, song.UpdatedAt
}

func isBetterDuplicate(a, b *model.SongAST) bool {
	at, am, as, au := scoreSongForDedupe(a)
	bt, bm, bs, bu := scoreSongForDedupe(b)
	if at != bt {
		return at > bt
	}
	if am != bm {
		return am > bm
	}
	if as != bs {
		return as > bs
	}
	return au > bu
}

func (s *Server) handleDedupeSongs(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireSaaSAuth(w, r); !ok {
		return
	}
	summaries, err := s.Store.ListSongs(r.Context(), "")
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list songs: "+err.Error())
		return
	}

	groups := make(map[string][]model.SongSummary)
	for _, sum := range summaries {
		key := songDedupeKey(sum.Title, sum.Artist)
		groups[key] = append(groups[key], sum)
	}

	removed := 0
	for _, group := range groups {
		if len(group) <= 1 {
			continue
		}
		var fulls []*model.SongAST
		for _, item := range group {
			full, getErr := s.Store.GetSong(r.Context(), item.ID)
			if getErr == nil && full != nil {
				fulls = append(fulls, full)
			}
		}
		if len(fulls) <= 1 {
			continue
		}
		bestIdx := 0
		for i := 1; i < len(fulls); i++ {
			if isBetterDuplicate(fulls[i], fulls[bestIdx]) {
				bestIdx = i
			}
		}
		for i, candidate := range fulls {
			if i == bestIdx {
				continue
			}
			if delErr := s.Store.DeleteSong(r.Context(), candidate.ID); delErr == nil {
				removed++
			}
		}
	}

	remaining, err := s.Store.ListSongs(r.Context(), "")
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to reload songs: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"removed": removed,
		"kept":    len(remaining),
		"songs":   remaining,
	})
}

func (s *Server) parseMultipartSongUpload(r *http.Request) (*model.SongAST, error) {
	if err := r.ParseMultipartForm(25 << 20); err != nil {
		return nil, fmt.Errorf("parse multipart form: %w", err)
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		return nil, fmt.Errorf("missing 'file' upload field: %w", err)
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, 25<<20))
	if err != nil {
		return nil, fmt.Errorf("read uploaded file: %w", err)
	}

	ext := strings.ToLower(filepath.Ext(header.Filename))
	baseTitle := strings.TrimSuffix(filepath.Base(header.Filename), filepath.Ext(header.Filename))
	if baseTitle == "" {
		baseTitle = "Untitled Song"
	}

	var song *model.SongAST
	var sourceKind string

	switch ext {
	case ".json":
		var parsed model.SongAST
		if err := json.Unmarshal(data, &parsed); err != nil {
			return nil, fmt.Errorf("invalid song JSON: %w", err)
		}
		song = &parsed
		sourceKind = "json"
	case ".xml", ".musicxml":
		parsed, err := parseMusicXML(data, baseTitle)
		if err != nil {
			return nil, err
		}
		song = parsed
		sourceKind = "musicxml"
	case ".gp", ".gp3", ".gp4", ".gp5", ".gpx":
		// Store raw Guitar Pro binary in <dataDir>/media/ and create a placeholder SongAST.
		mediaDir := filepath.Join(s.DataDir, "media")
		if err := os.MkdirAll(mediaDir, 0o755); err != nil {
			return nil, fmt.Errorf("create media dir: %w", err)
		}
		storedName := fmt.Sprintf("%s%s", uuid.NewString(), ext)
		if err := os.WriteFile(filepath.Join(mediaDir, storedName), data, 0o644); err != nil {
			return nil, fmt.Errorf("save guitar pro file: %w", err)
		}
		song = &model.SongAST{
			ID:            uuid.NewString(),
			Title:         baseTitle,
			Artist:        "Unknown Artist",
			Source:        header.Filename,
			Tempo:         120,
			TimeSignature: model.TimeSignature{Numerator: 4, Denominator: 4},
			KeySignature:  "C",
			Tuning:        model.StandardTunings["e-standard"],
			Capo:          0,
			SyncPoints:    []model.SyncPoint{{BarIndex: 0, BeatOffset: 0, TimeMs: 0}},
			Sections: []model.Section{
				{
					ID:   "main",
					Name: "Imported Guitar Pro (" + storedName + ")",
					Measures: []model.Measure{
						{Index: 0, Beats: []model.Beat{{Duration: 4, Notes: []model.Note{}}}},
					},
				},
			},
		}
		sourceKind = "gp"
	default:
		return nil, fmt.Errorf("unsupported song file extension %q (supported: .json, .musicxml, .xml, .gp)", ext)
	}

	if song.ID == "" || !isSafePathSegment(song.ID) {
		song.ID = uuid.NewString()
	}

	cleanFilename := sanitizeUploadFilename(header.Filename, ext)
	uploadDir := filepath.Join(s.DataDir, "uploads", song.ID)
	if err := os.MkdirAll(uploadDir, 0o755); err != nil {
		return nil, fmt.Errorf("create upload dir: %w", err)
	}
	if err := os.WriteFile(filepath.Join(uploadDir, cleanFilename), data, 0o644); err != nil {
		return nil, fmt.Errorf("save original upload: %w", err)
	}
	song.SourceDocument = &model.SourceDocument{
		Kind:     sourceKind,
		Filename: cleanFilename,
		URL:      "/api/songs/" + song.ID + "/source",
	}
	return song, nil
}

type songSourceInfoResponse struct {
	Available     bool   `json:"available"`
	Kind          string `json:"kind,omitempty"`
	Filename      string `json:"filename,omitempty"`
	URL           string `json:"url,omitempty"`
	StartPage     int    `json:"startPage,omitempty"`
	EndPage       int    `json:"endPage,omitempty"`
	PageCount     int    `json:"pageCount,omitempty"`
	BookID        string `json:"bookId,omitempty"`
	Focused       bool   `json:"focused"`
	OriginalRange string `json:"originalRange,omitempty"`
}

var (
	sourcePageRangeRe          = regexp.MustCompile(`\(pp?\.\s*(\d+)(?:\s*[-–]\s*(\d+))?\)`)
	focusedFilenamePageRangeRe = regexp.MustCompile(`-pp(\d+)-(\d+)\.pdf$`)
)

func (s *Server) handleGetSongSourceInfo(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	song, err := s.Store.GetSong(r.Context(), id)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "song not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	info, _, _ := s.resolveSongSource(r.Context(), song)
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) handleGetSongSource(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	song, err := s.Store.GetSong(r.Context(), id)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "song not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	info, filePath, found := s.resolveSongSource(r.Context(), song)
	if !found || filePath == "" {
		writeError(w, http.StatusNotFound, "source file not found")
		return
	}

	f, err := os.Open(filePath)
	if err != nil {
		if os.IsNotExist(err) {
			writeError(w, http.StatusNotFound, "source file not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to open source file")
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		writeError(w, http.StatusNotFound, "source file not found")
		return
	}

	w.Header().Set("Content-Type", contentTypeForSource(info.Kind, info.Filename))
	safeHeaderName := strings.NewReplacer(`"`, "", "\r", "", "\n", "").Replace(info.Filename)
	if safeHeaderName == "" {
		safeHeaderName = "source"
	}
	w.Header().Set("Content-Disposition", fmt.Sprintf(`inline; filename="%s"`, safeHeaderName))
	if from := r.URL.Query().Get("from"); from != "" {
		serveFilePiece(w, f, stat.Size(), from)
		return
	}
	http.ServeContent(w, r, safeHeaderName, stat.ModTime(), f)
}

const filePieceBytes = 16 << 20

// serveFilePiece answers with part of a file. Hosting drops Range headers and refuses
// responses over 32 MB, so the page asks for one offset at a time.
func serveFilePiece(w http.ResponseWriter, f io.ReadSeeker, size int64, from string) {
	start, err := strconv.ParseInt(from, 10, 64)
	if err != nil || start < 0 || start > size {
		writeError(w, http.StatusBadRequest, "invalid offset")
		return
	}
	if _, err := f.Seek(start, io.SeekStart); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to read source file")
		return
	}
	n := min(size-start, filePieceBytes)
	w.Header().Set("X-File-Size", strconv.FormatInt(size, 10))
	w.Header().Set("Content-Length", strconv.FormatInt(n, 10))
	_, _ = io.CopyN(w, f, n)
}

func (s *Server) resolveSongSource(ctx context.Context, song *model.SongAST) (songSourceInfoResponse, string, bool) {
	if song == nil {
		return songSourceInfoResponse{Available: false}, "", false
	}

	uploadsRoot := filepath.Join(s.DataDir, "uploads")
	var bookID string
	if song.SourceDocument != nil {
		bookID = song.SourceDocument.BookID
	}

	// 1. First check if a focused per-song PDF already exists in <dataDir>/uploads/<songID>/.
	if isSafePathSegment(song.ID) {
		if sd := song.SourceDocument; sd != nil && sd.Filename != "" && isSafePathSegment(sd.Filename) {
			upPath := filepath.Join(uploadsRoot, song.ID, sd.Filename)
			if verified, ok := verifyFileUnderDir(uploadsRoot, upPath); ok {
				kind := sd.Kind
				if kind == "" {
					kind = sourceKindFromFilename(sd.Filename)
				}
				if kind == "pdf" {
					pageCount := sd.PageCount
					if detected := pdfomr.DetectPageCount(verified); detected > 0 {
						pageCount = detected
					}
					if pageCount < 1 {
						pageCount = 1
					}
					return songSourceInfoResponse{
						Available:     true,
						Kind:          "pdf",
						Filename:      sd.Filename,
						URL:           "/api/songs/" + song.ID + "/source",
						StartPage:     1,
						EndPage:       pageCount,
						PageCount:     pageCount,
						BookID:        sd.BookID,
						Focused:       true,
						OriginalRange: originalRangeForSong(song, sd.Filename, 0, 0),
					}, verified, true
				}
				return songSourceInfoResponse{
					Available: true,
					Kind:      kind,
					Filename:  sd.Filename,
					URL:       "/api/songs/" + song.ID + "/source",
					StartPage: sd.StartPage,
					EndPage:   sd.EndPage,
					PageCount: sd.PageCount,
					BookID:    sd.BookID,
				}, verified, true
			}
		}

		songUploadDir := filepath.Join(uploadsRoot, song.ID)
		if entries, err := os.ReadDir(songUploadDir); err == nil {
			for _, ent := range entries {
				if ent.IsDir() {
					continue
				}
				name := ent.Name()
				if strings.ToLower(filepath.Ext(name)) != ".pdf" {
					continue
				}
				candidate := filepath.Join(songUploadDir, name)
				if verified, ok := verifyFileUnderDir(uploadsRoot, candidate); ok {
					pageCount := pdfomr.DetectPageCount(verified)
					if pageCount < 1 {
						pageCount = 1
					}
					return songSourceInfoResponse{
						Available:     true,
						Kind:          "pdf",
						Filename:      name,
						URL:           "/api/songs/" + song.ID + "/source",
						StartPage:     1,
						EndPage:       pageCount,
						PageCount:     pageCount,
						BookID:        bookID,
						Focused:       true,
						OriginalRange: originalRangeForSong(song, name, 0, 0),
					}, verified, true
				}
			}
		}
	}

	// 2. Explicit SourceDocument pointing to a songbook PDF (lazily split to focused PDF if ranged).
	if sd := song.SourceDocument; sd != nil && sd.Kind == "pdf" && sd.BookID != "" && isSafePathSegment(sd.BookID) {
		songbooksRoot := filepath.Join(s.DataDir, "songbooks")
		pdfPath := filepath.Join(songbooksRoot, sd.BookID, "source.pdf")
		if verified, ok := verifyFileUnderDir(songbooksRoot, pdfPath); ok {
			startPage, endPage := sd.StartPage, sd.EndPage
			if startPage == 0 {
				startPage, endPage = parsePageRange(song.Source)
			}
			bookPageCount := sd.PageCount
			if detected := pdfomr.DetectPageCount(verified); detected > bookPageCount {
				bookPageCount = detected
			}
			info, resolvedPath := s.tryLazySplitBookPDF(song, verified, sd.BookID, sd.Filename, startPage, endPage, bookPageCount)
			return info, resolvedPath, true
		}
	}

	// 3. Fallback: check <dataDir>/uploads/<songID>/ for any non-PDF preserved upload.
	if isSafePathSegment(song.ID) {
		songUploadDir := filepath.Join(uploadsRoot, song.ID)
		if entries, err := os.ReadDir(songUploadDir); err == nil {
			for _, ent := range entries {
				if ent.IsDir() {
					continue
				}
				name := ent.Name()
				candidate := filepath.Join(songUploadDir, name)
				if verified, ok := verifyFileUnderDir(uploadsRoot, candidate); ok {
					return songSourceInfoResponse{
						Available: true,
						Kind:      sourceKindFromFilename(name),
						Filename:  name,
						URL:       "/api/songs/" + song.ID + "/source",
					}, verified, true
				}
			}
		}
	}

	// 4. Fallback: match song.Source against uploaded songbooks in SQLite (lazily splitting if ranged).
	if src := strings.TrimSpace(song.Source); src != "" {
		books, err := s.Store.ListSongbooks(ctx)
		if err == nil && len(books) > 0 {
			startPage, endPage := parsePageRange(src)
			cleanedSrc := src
			if strings.HasPrefix(strings.ToLower(cleanedSrc), "songbook:") {
				cleanedSrc = strings.TrimSpace(cleanedSrc[len("songbook:"):])
			}
			cleanedSrc = strings.TrimSpace(sourcePageRangeRe.ReplaceAllString(cleanedSrc, ""))

			var matched *model.Songbook
			for i := range books {
				sb := &books[i]
				if sb.Filename != "" && (strings.EqualFold(sb.Filename, cleanedSrc) || strings.Contains(strings.ToLower(src), strings.ToLower(sb.Filename))) {
					matched = sb
					break
				}
			}
			if matched == nil && strings.HasPrefix(strings.ToLower(src), "songbook:") {
				for i := range books {
					sb := &books[i]
					for _, entry := range sb.TOC {
						if strings.EqualFold(strings.TrimSpace(entry.Title), strings.TrimSpace(song.Title)) {
							matched = sb
							break
						}
					}
					if matched != nil {
						break
					}
				}
			}

			if matched != nil && isSafePathSegment(matched.ID) {
				if startPage == 0 {
					for _, entry := range matched.TOC {
						if strings.EqualFold(strings.TrimSpace(entry.Title), strings.TrimSpace(song.Title)) {
							startPage = entry.StartPage
							endPage = entry.EndPage
							break
						}
					}
				}
				songbooksRoot := filepath.Join(s.DataDir, "songbooks")
				pdfPath := filepath.Join(songbooksRoot, matched.ID, "source.pdf")
				if verified, ok := verifyFileUnderDir(songbooksRoot, pdfPath); ok {
					bookPageCount := matched.PageCount
					if detected := pdfomr.DetectPageCount(verified); detected > bookPageCount {
						bookPageCount = detected
					}
					info, resolvedPath := s.tryLazySplitBookPDF(song, verified, matched.ID, matched.Filename, startPage, endPage, bookPageCount)
					return info, resolvedPath, true
				}
			}
		}
	}

	return songSourceInfoResponse{Available: false}, "", false
}

func (s *Server) tryLazySplitBookPDF(
	song *model.SongAST,
	bookPDFPath, bookID, bookFilename string,
	startPage, endPage, bookPageCount int,
) (songSourceInfoResponse, string) {
	originalRange := formatPageRange(startPage, endPage)
	isSubRange := startPage >= 1 && endPage >= startPage && (startPage > 1 || (bookPageCount > 0 && endPage < bookPageCount))

	if isSubRange && isSafePathSegment(song.ID) {
		focusedFilename := fmt.Sprintf("%s-pp%d-%d.pdf", songFileSlug(song.Title), startPage, endPage)
		focusedPath := filepath.Join(s.DataDir, "uploads", song.ID, focusedFilename)
		if err := pdfomr.SplitPDFPages(bookPDFPath, startPage, endPage, focusedPath); err == nil {
			focusedPages := endPage - startPage + 1
			return songSourceInfoResponse{
				Available:     true,
				Kind:          "pdf",
				Filename:      focusedFilename,
				URL:           "/api/songs/" + song.ID + "/source",
				StartPage:     1,
				EndPage:       focusedPages,
				PageCount:     focusedPages,
				BookID:        bookID,
				Focused:       true,
				OriginalRange: originalRange,
			}, focusedPath
		}
	}

	return songSourceInfoResponse{
		Available:     true,
		Kind:          "pdf",
		Filename:      bookFilename,
		URL:           "/api/songs/" + song.ID + "/source",
		StartPage:     startPage,
		EndPage:       endPage,
		PageCount:     bookPageCount,
		BookID:        bookID,
		Focused:       false,
		OriginalRange: originalRange,
	}, bookPDFPath
}

func formatPageRange(start, end int) string {
	if start <= 0 {
		return ""
	}
	if end <= start {
		return fmt.Sprintf("p. %d", start)
	}
	return fmt.Sprintf("pp. %d–%d", start, end)
}

func originalRangeForSong(song *model.SongAST, filename string, fallbackStart, fallbackEnd int) string {
	if song != nil {
		if s, e := parsePageRange(song.Source); s > 0 {
			return formatPageRange(s, e)
		}
	}
	if m := focusedFilenamePageRangeRe.FindStringSubmatch(filename); len(m) == 3 {
		if s, err1 := strconv.Atoi(m[1]); err1 == nil {
			if e, err2 := strconv.Atoi(m[2]); err2 == nil {
				return formatPageRange(s, e)
			}
		}
	}
	return formatPageRange(fallbackStart, fallbackEnd)
}

func songFileSlug(title string) string {
	lower := strings.ToLower(strings.TrimSpace(title))
	var b strings.Builder
	prevDash := false
	for _, r := range lower {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			prevDash = false
		} else if !prevDash && b.Len() > 0 {
			b.WriteRune('-')
			prevDash = true
		}
	}
	slug := strings.Trim(b.String(), "-")
	if slug == "" {
		return "song"
	}
	return slug
}

func parsePageRange(src string) (int, int) {
	m := sourcePageRangeRe.FindStringSubmatch(src)
	if len(m) < 2 {
		return 0, 0
	}
	start, err := strconv.Atoi(m[1])
	if err != nil {
		return 0, 0
	}
	end := start
	if len(m) >= 3 && m[2] != "" {
		if parsedEnd, err := strconv.Atoi(m[2]); err == nil {
			end = parsedEnd
		}
	}
	return start, end
}

func isSafePathSegment(seg string) bool {
	if seg == "" || seg == "." || seg == ".." {
		return false
	}
	if strings.Contains(seg, "/") || strings.Contains(seg, "\\") || strings.Contains(seg, "..") {
		return false
	}
	return filepath.Base(seg) == seg
}

func sanitizeUploadFilename(original, ext string) string {
	base := filepath.Base(original)
	base = strings.TrimSpace(base)
	base = strings.NewReplacer("/", "_", "\\", "_", "..", "_").Replace(base)
	if base == "" || base == "." || base == ".." {
		return "source" + ext
	}
	return base
}

func verifyFileUnderDir(baseDir, targetPath string) (string, bool) {
	absBase, err := filepath.Abs(baseDir)
	if err != nil {
		return "", false
	}
	absTarget, err := filepath.Abs(targetPath)
	if err != nil {
		return "", false
	}
	if !strings.HasPrefix(absTarget, absBase+string(os.PathSeparator)) {
		return "", false
	}
	stat, err := os.Stat(absTarget)
	if err != nil || stat.IsDir() {
		return "", false
	}
	return absTarget, true
}

func sourceKindFromFilename(filename string) string {
	switch strings.ToLower(filepath.Ext(filename)) {
	case ".pdf":
		return "pdf"
	case ".xml", ".musicxml":
		return "musicxml"
	case ".json":
		return "json"
	case ".gp", ".gp3", ".gp4", ".gp5", ".gpx":
		return "gp"
	default:
		return "file"
	}
}

func contentTypeForSource(kind, filename string) string {
	switch strings.ToLower(kind) {
	case "pdf":
		return "application/pdf"
	case "musicxml":
		return "application/xml; charset=utf-8"
	case "json":
		return "application/json; charset=utf-8"
	case "gp":
		return "application/octet-stream"
	}
	switch strings.ToLower(filepath.Ext(filename)) {
	case ".pdf":
		return "application/pdf"
	case ".xml", ".musicxml":
		return "application/xml; charset=utf-8"
	case ".json":
		return "application/json; charset=utf-8"
	default:
		return "application/octet-stream"
	}
}

// Minimal MusicXML structures for basic score-partwise import.
type mxmlScorePartwise struct {
	Work struct {
		WorkTitle string `xml:"work-title"`
	} `xml:"work"`
	MovementTitle  string `xml:"movement-title"`
	Identification struct {
		Creators []struct {
			Type string `xml:"type,attr"`
			Name string `xml:",chardata"`
		} `xml:"creator"`
	} `xml:"identification"`
	Parts []struct {
		Measures []struct {
			Number    string `xml:"number,attr"`
			Harmonies []struct {
				Root struct {
					Step  string `xml:"root-step"`
					Alter int    `xml:"root-alter"`
				} `xml:"root"`
				Kind string `xml:"kind"`
			} `xml:"harmony"`
			Notes []struct {
				Type      string    `xml:"type"`
				Chord     *struct{} `xml:"chord"`
				Notations struct {
					Technical struct {
						String int `xml:"string"`
						Fret   int `xml:"fret"`
					} `xml:"technical"`
				} `xml:"notations"`
				Lyrics []struct {
					Text string `xml:"text"`
				} `xml:"lyric"`
			} `xml:"note"`
		} `xml:"measure"`
	} `xml:"part"`
}

func parseMusicXML(data []byte, fallbackTitle string) (*model.SongAST, error) {
	var score mxmlScorePartwise
	if err := xml.Unmarshal(data, &score); err != nil {
		return nil, fmt.Errorf("invalid MusicXML: %w", err)
	}

	title := strings.TrimSpace(score.Work.WorkTitle)
	if title == "" {
		title = strings.TrimSpace(score.MovementTitle)
	}
	if title == "" {
		title = fallbackTitle
	}

	artist := "Unknown Artist"
	arranger := ""
	for _, c := range score.Identification.Creators {
		name := strings.TrimSpace(c.Name)
		if name == "" {
			continue
		}
		switch strings.ToLower(c.Type) {
		case "composer", "lyricist":
			if artist == "Unknown Artist" {
				artist = name
			}
		case "arranger":
			arranger = name
		default:
			if artist == "Unknown Artist" {
				artist = name
			}
		}
	}

	var measures []model.Measure
	if len(score.Parts) > 0 {
		for idx, m := range score.Parts[0].Measures {
			chord := ""
			if len(m.Harmonies) > 0 {
				h := m.Harmonies[0]
				chord = h.Root.Step
				if h.Root.Alter == 1 {
					chord += "#"
				} else if h.Root.Alter == -1 {
					chord += "b"
				}
				switch strings.ToLower(strings.TrimSpace(h.Kind)) {
				case "minor":
					chord += "m"
				case "dominant":
					chord += "7"
				case "minor-seventh":
					chord += "m7"
				case "major-seventh":
					chord += "maj7"
				}
			}

			var beats []model.Beat
			for _, n := range m.Notes {
				dur := musicXMLDuration(n.Type)
				var noteItem *model.Note
				if n.Notations.Technical.String >= 1 && n.Notations.Technical.String <= 6 {
					noteItem = &model.Note{
						String: n.Notations.Technical.String,
						Fret:   n.Notations.Technical.Fret,
					}
				}
				lyric := ""
				if len(n.Lyrics) > 0 {
					lyric = strings.TrimSpace(n.Lyrics[0].Text)
				}

				if n.Chord != nil && len(beats) > 0 {
					if noteItem != nil {
						beats[len(beats)-1].Notes = append(beats[len(beats)-1].Notes, *noteItem)
					}
					continue
				}

				b := model.Beat{
					Duration: dur,
					Lyric:    lyric,
					Notes:    []model.Note{},
				}
				if len(beats) == 0 && chord != "" {
					b.Chord = chord
				}
				if noteItem != nil {
					b.Notes = append(b.Notes, *noteItem)
				}
				beats = append(beats, b)
			}

			if len(beats) == 0 {
				beats = []model.Beat{{Duration: 4, Chord: chord, Notes: []model.Note{}}}
			}

			measures = append(measures, model.Measure{
				Index: idx,
				Chord: chord,
				Beats: beats,
			})
		}
	}

	if len(measures) == 0 {
		measures = []model.Measure{{Index: 0, Beats: []model.Beat{{Duration: 4, Notes: []model.Note{}}}}}
	}

	return &model.SongAST{
		ID:            uuid.NewString(),
		Title:         title,
		Artist:        artist,
		Arranger:      arranger,
		Source:        "musicxml-import",
		Tempo:         120,
		TimeSignature: model.TimeSignature{Numerator: 4, Denominator: 4},
		KeySignature:  "C",
		Tuning:        model.StandardTunings["e-standard"],
		Capo:          0,
		SyncPoints:    []model.SyncPoint{{BarIndex: 0, BeatOffset: 0, TimeMs: 0}},
		Sections: []model.Section{
			{
				ID:       "main",
				Name:     "Main",
				Measures: measures,
			},
		},
	}, nil
}

func musicXMLDuration(t string) int {
	switch strings.ToLower(strings.TrimSpace(t)) {
	case "whole":
		return 1
	case "half":
		return 2
	case "eighth":
		return 8
	case "16th":
		return 16
	default:
		return 4
	}
}
