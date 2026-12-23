package api

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func (s *Server) handleListVoicings(w http.ResponseWriter, r *http.Request) {
	chord := strings.TrimSpace(r.URL.Query().Get("chord"))
	tuning := strings.TrimSpace(r.URL.Query().Get("tuning"))
	voicings, err := s.Store.ListVoicings(r.Context(), chord, tuning)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, voicings)
}

func (s *Server) handleCreateVoicing(w http.ResponseWriter, r *http.Request) {
	var v model.Voicing
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&v); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error())
		return
	}
	if err := model.ValidateVoicing(&v); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	saved, err := s.Store.SaveVoicing(r.Context(), &v)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, saved)
}
