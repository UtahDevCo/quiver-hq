package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
)

type createShareRequest struct {
	SongID        string `json:"songId"`
	Mode          string `json:"mode"` // "unlisted" | "e2ee"
	EncryptedBlob string `json:"encryptedBlob,omitempty"`
}

func (s *Server) handleCreateShare(w http.ResponseWriter, r *http.Request) {
	uid, ok := s.requireSaaSAuth(w, r)
	if !ok {
		return
	}
	var req createShareRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 10<<20)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error())
		return
	}

	req.Mode = strings.ToLower(strings.TrimSpace(req.Mode))
	if req.Mode == "" {
		req.Mode = "unlisted"
	}
	snapshot := model.ShareSnapshot{
		OwnerUID: uid,
		SongID:   strings.TrimSpace(req.SongID),
		Mode:     req.Mode,
	}

	switch req.Mode {
	case "unlisted":
		song, err := s.Store.GetSong(r.Context(), snapshot.SongID)
		if errors.Is(err, db.ErrNotFound) {
			writeError(w, http.StatusNotFound, "song not found")
			return
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		payload, err := json.Marshal(song.ForSharing())
		if err != nil {
			writeError(w, http.StatusInternalServerError, "marshal shared song: "+err.Error())
			return
		}
		snapshot.PayloadJSON = string(payload)

	case "e2ee":
		// The server cannot read this blob. The client applies the same rule as
		// SongAST.ForSharing before encrypting.
		if strings.TrimSpace(req.EncryptedBlob) == "" {
			writeError(w, http.StatusBadRequest, "encryptedBlob is required for e2ee shares")
			return
		}
		snapshot.EncryptedBlob = req.EncryptedBlob

	default:
		writeError(w, http.StatusBadRequest, "mode must be unlisted or e2ee")
		return
	}

	if err := s.Shares.Create(r.Context(), &snapshot); err != nil {
		writeError(w, http.StatusInternalServerError, "save share: "+err.Error())
		return
	}
	if err := s.Store.RecordShare(r.Context(), &snapshot); err != nil {
		writeError(w, http.StatusInternalServerError, "record share: "+err.Error())
		return
	}

	writeJSON(w, http.StatusCreated, map[string]string{
		"token":    snapshot.ID,
		"shareUrl": "/s/" + snapshot.ID,
		"mode":     snapshot.Mode,
	})
}

func (s *Server) handleGetShare(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Robots-Tag", "noindex")
	snapshot, err := s.Shares.Get(r.Context(), r.PathValue("token"))
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "share not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	snapshot.OwnerUID = ""
	writeJSON(w, http.StatusOK, snapshot)
}

func (s *Server) handleListSongShares(w http.ResponseWriter, r *http.Request) {
	shares, err := s.Store.ListShares(r.Context(), r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, shares)
}

func (s *Server) handleDeleteShare(w http.ResponseWriter, r *http.Request) {
	uid, ok := s.requireSaaSAuth(w, r)
	if !ok {
		return
	}
	token := r.PathValue("token")
	err := s.Shares.Delete(r.Context(), token, uid)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "share not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := s.Store.ForgetShare(r.Context(), token); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
