package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
)

const (
	maxSingalongSongs = 100
	maxSingalongTitle = 80
)

// readSingalong builds the public copy from the songs as they are now. It answers the request
// itself when it can't.
func (s *Server) readSingalong(w http.ResponseWriter, r *http.Request, uid string) (*model.Singalong, *model.SingalongRecord) {
	var req struct {
		Title   string   `json:"title"`
		SongIDs []string `json:"songIds"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error())
		return nil, nil
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = "Singalong"
	}
	if letters := []rune(title); len(letters) > maxSingalongTitle {
		title = string(letters[:maxSingalongTitle])
	}
	ids := dedupeStrings(req.SongIDs)
	if len(ids) > maxSingalongSongs {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("A singalong can hold up to %d songs.", maxSingalongSongs))
		return nil, nil
	}

	now := time.Now().UTC().Format(time.RFC3339)
	set := &model.Singalong{OwnerUID: uid, Title: title, CreatedAt: now, UpdatedAt: now}
	rec := &model.SingalongRecord{Title: title, SongIDs: []string{}, UpdatedAt: now}
	for _, id := range ids {
		song, err := s.Store.GetSong(r.Context(), id)
		if errors.Is(err, db.ErrNotFound) {
			continue // Deleted since the list was made.
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return nil, nil
		}
		set.Songs = append(set.Songs, song.ForSinging())
		rec.SongIDs = append(rec.SongIDs, id)
	}
	if len(set.Songs) == 0 {
		writeError(w, http.StatusBadRequest, "Choose at least one song.")
		return nil, nil
	}
	return set, rec
}

func (s *Server) saveSingalongRecord(w http.ResponseWriter, r *http.Request, status int, set *model.Singalong, rec *model.SingalongRecord) {
	rec.Code, rec.CreatedAt = set.Code, set.CreatedAt
	if err := s.Store.SaveSingalong(r.Context(), rec); err != nil {
		writeError(w, http.StatusInternalServerError, "record singalong: "+err.Error())
		return
	}
	writeJSON(w, status, rec)
}

func (s *Server) handleCreateSingalong(w http.ResponseWriter, r *http.Request) {
	uid, ok := s.requireSaaSAuth(w, r)
	if !ok {
		return
	}
	set, rec := s.readSingalong(w, r, uid)
	if set == nil {
		return
	}
	if err := s.Singalongs.Create(set); err != nil {
		writeError(w, http.StatusInternalServerError, "save singalong: "+err.Error())
		return
	}
	s.saveSingalongRecord(w, r, http.StatusCreated, set, rec)
}

func (s *Server) handleUpdateSingalong(w http.ResponseWriter, r *http.Request) {
	uid, ok := s.requireSaaSAuth(w, r)
	if !ok {
		return
	}
	set, rec := s.readSingalong(w, r, uid)
	if set == nil {
		return
	}
	set.Code = r.PathValue("code")
	if err := s.Singalongs.Replace(set); err != nil {
		writeSingalongError(w, err)
		return
	}
	s.saveSingalongRecord(w, r, http.StatusOK, set, rec)
}

func (s *Server) handleDeleteSingalong(w http.ResponseWriter, r *http.Request) {
	uid, ok := s.requireSaaSAuth(w, r)
	if !ok {
		return
	}
	code := r.PathValue("code")
	if err := s.Singalongs.Delete(code, uid); err != nil {
		writeSingalongError(w, err)
		return
	}
	if err := s.Store.DeleteSingalong(r.Context(), code); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleListSingalongs(w http.ResponseWriter, r *http.Request) {
	list, err := s.Store.ListSingalongs(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// handleGetSingalong is open to anyone with the link.
func (s *Server) handleGetSingalong(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Robots-Tag", "noindex")
	set, err := s.Singalongs.Get(r.PathValue("code"))
	if err != nil {
		writeSingalongError(w, err)
		return
	}
	set.OwnerUID = ""
	writeJSON(w, http.StatusOK, set)
}

func writeSingalongError(w http.ResponseWriter, err error) {
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "singalong not found")
		return
	}
	writeError(w, http.StatusInternalServerError, err.Error())
}
