package api

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/google/uuid"
)

const maxSongbookBytes = 1 << 30

const songbookTooBigMessage = "The limit is 1 GB. Split the PDF into smaller files, then add them one at a time."

func (s *Server) incomingPDF(id string) string {
	return filepath.Join(s.DataDir, "incoming", id+".pdf")
}

// handleStartSongbookUpload returns a URL the browser sends a large PDF to. The URL is
// empty when there's no bucket, which means the API itself can take a file of any size.
func (s *Server) handleStartSongbookUpload(w http.ResponseWriter, r *http.Request) {
	uid, ok := s.requireSaaSAuth(w, r)
	if !ok {
		return
	}
	var req struct {
		Size int64 `json:"size"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&req); err != nil || req.Size <= 0 {
		writeError(w, http.StatusBadRequest, "size is required")
		return
	}
	if req.Size > maxSongbookBytes {
		writeError(w, http.StatusRequestEntityTooLarge, songbookTooBigMessage)
		return
	}
	if s.Uploads == nil {
		writeJSON(w, http.StatusOK, map[string]string{"id": "", "uploadUrl": ""})
		return
	}
	id := uuid.NewString()
	// The mounted bucket only lists a folder that was created through the mount.
	if err := os.MkdirAll(filepath.Dir(s.incomingPDF(id)), 0o700); err != nil {
		writeError(w, http.StatusInternalServerError, "The upload could not start. Try again.")
		return
	}
	object := "users/" + uid + "/incoming/" + id + ".pdf"
	uploadURL, err := s.Uploads.Start(r.Context(), object, "application/pdf", r.Header.Get("Origin"), req.Size)
	if err != nil {
		log.Printf("saas: %v", err)
		writeError(w, http.StatusBadGateway, "The upload could not start. Try again.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"id": id, "uploadUrl": uploadURL})
}

// handleFinishSongbookUpload turns a PDF that has reached the bucket into a songbook.
func (s *Server) handleFinishSongbookUpload(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireSaaSAuth(w, r); !ok {
		return
	}
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "upload not found")
		return
	}
	var req struct {
		Filename string `json:"filename"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "filename is required")
		return
	}
	name := filepath.Base(req.Filename)
	if !strings.EqualFold(filepath.Ext(name), ".pdf") {
		writeError(w, http.StatusBadRequest, "Choose a PDF file.")
		return
	}
	path := s.incomingPDF(id.String())
	valid, err := fileIsPDF(path)
	if err != nil {
		writeError(w, http.StatusNotFound, "The upload didn’t finish. Try again.")
		return
	}
	if !valid {
		_ = os.Remove(path)
		writeError(w, http.StatusBadRequest, notPDFMessage)
		return
	}
	s.saveSongbook(w, r, name, func(dest string) error { return os.Rename(path, dest) })
}

func fileIsPDF(path string) (bool, error) {
	f, err := os.Open(path)
	if err != nil {
		return false, err
	}
	defer f.Close()
	head := make([]byte, 1024)
	n, _ := io.ReadFull(f, head)
	return isPDF(head[:n]), nil
}
