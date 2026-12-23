package api

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
	"github.com/quiver-hq/quiver-guitar/internal/pdfomr"
)

const maxSourcePDFBytes = 64 << 20

const notPDFMessage = "It’s named like a PDF, but it isn’t one. Export it again, or choose another file."

// isPDF looks for the marker PDF readers accept anywhere in the first kilobyte.
func isPDF(data []byte) bool {
	return bytes.Contains(data[:min(len(data), 1024)], []byte("%PDF-"))
}

// handleAttachSongSource replaces a song's original with an uploaded PDF.
func (s *Server) handleAttachSongSource(w http.ResponseWriter, r *http.Request) {
	song, ok := s.loadSongForSource(w, r)
	if !ok {
		return
	}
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
	name := filepath.Base(header.Filename)
	if !strings.EqualFold(filepath.Ext(name), ".pdf") || !isSafePathSegment(name) {
		writeError(w, http.StatusBadRequest, "Choose a PDF file.")
		return
	}
	data, err := io.ReadAll(io.LimitReader(file, maxSourcePDFBytes+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "failed to read upload")
		return
	}
	if len(data) > maxSourcePDFBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "That PDF is larger than 64 MB.")
		return
	}
	if !isPDF(data) {
		writeError(w, http.StatusBadRequest, notPDFMessage)
		return
	}

	dir := filepath.Join(s.DataDir, "uploads", song.ID)
	if err := os.RemoveAll(dir); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to replace the old original")
		return
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to prepare upload directory")
		return
	}
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, data, 0o644); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save the PDF")
		return
	}
	pages := max(1, pdfomr.DetectPageCount(path))
	song.Source = ""
	song.SourceDocument = &model.SourceDocument{
		Kind:      "pdf",
		Filename:  name,
		URL:       "/api/songs/" + song.ID + "/source",
		StartPage: 1,
		EndPage:   pages,
		PageCount: pages,
	}
	s.saveSongSource(w, r, song)
}

// handleRemoveSongSource deletes a song's original. A songbook it came from is kept.
func (s *Server) handleRemoveSongSource(w http.ResponseWriter, r *http.Request) {
	song, ok := s.loadSongForSource(w, r)
	if !ok {
		return
	}
	if err := os.RemoveAll(filepath.Join(s.DataDir, "uploads", song.ID)); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to delete the original")
		return
	}
	song.Source = ""
	song.SourceDocument = nil
	s.saveSongSource(w, r, song)
}

func (s *Server) loadSongForSource(w http.ResponseWriter, r *http.Request) (*model.SongAST, bool) {
	if _, ok := s.requireSaaSAuth(w, r); !ok {
		return nil, false
	}
	song, err := s.Store.GetSong(r.Context(), r.PathValue("id"))
	if errors.Is(err, db.ErrNotFound) || (err == nil && !isSafePathSegment(song.ID)) {
		writeError(w, http.StatusNotFound, "song not found")
		return nil, false
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load song: "+err.Error())
		return nil, false
	}
	return song, true
}

func (s *Server) saveSongSource(w http.ResponseWriter, r *http.Request, song *model.SongAST) {
	saved, err := s.Store.SaveSong(r.Context(), song)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save song: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, saved)
}
