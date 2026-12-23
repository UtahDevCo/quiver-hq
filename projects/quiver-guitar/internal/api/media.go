package api

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/google/uuid"
)

var allowedAudioExts = map[string]bool{
	".mp3": true,
	".wav": true,
	".m4a": true,
	".ogg": true,
}

func (s *Server) handleMediaUpload(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(100 << 20); err != nil {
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
	if !allowedAudioExts[ext] {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("unsupported audio format %q (allowed: .mp3, .wav, .m4a, .ogg)", ext))
		return
	}

	mediaDir := filepath.Join(s.DataDir, "media")
	if err := os.MkdirAll(mediaDir, 0o755); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to prepare media directory")
		return
	}

	filename := uuid.NewString() + ext
	destPath := filepath.Join(mediaDir, filename)
	out, err := os.Create(destPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create media file")
		return
	}
	defer out.Close()

	if _, err := io.Copy(out, io.LimitReader(file, 100<<20)); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save media file")
		return
	}

	writeJSON(w, http.StatusCreated, map[string]string{
		"filename": filename,
		"url":      "/api/media/" + filename,
	})
}

func (s *Server) handleMediaServe(w http.ResponseWriter, r *http.Request) {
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

	mediaDir := filepath.Join(s.DataDir, "media")
	fullPath := filepath.Join(mediaDir, cleanName)
	absDir, err := filepath.Abs(mediaDir)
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
			writeError(w, http.StatusNotFound, "media file not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to open media file")
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		writeError(w, http.StatusNotFound, "media file not found")
		return
	}

	http.ServeContent(w, r, cleanName, stat.ModTime(), f)
}
