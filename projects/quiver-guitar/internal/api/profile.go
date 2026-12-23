package api

import (
	"encoding/json"
	"io"
	"net/http"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func (s *Server) handleGetProfile(w http.ResponseWriter, r *http.Request) {
	profile, err := s.Store.GetProfile(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, profile)
}

func (s *Server) handleUpdateProfile(w http.ResponseWriter, r *http.Request) {
	var profile model.GuitarProfile
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&profile); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error())
		return
	}
	profile.ID = "default"
	if len(profile.Strings) != 6 {
		if t, ok := model.StandardTunings[profile.TuningID]; ok {
			profile.Strings = t.Strings
			if profile.TuningName == "" {
				profile.TuningName = t.Name
			}
		} else {
			writeError(w, http.StatusBadRequest, "strings must have 6 MIDI note values or reference a known tuningId")
			return
		}
	}
	if profile.DefaultCapoMode == "" {
		profile.DefaultCapoMode = "compensate"
	}

	saved, err := s.Store.SaveProfile(r.Context(), &profile)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, saved)
}
