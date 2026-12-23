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

func (s *Server) handleListAnnotations(w http.ResponseWriter, r *http.Request) {
	songID := r.PathValue("id")
	items, err := s.Store.ListAnnotations(r.Context(), songID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleCreateAnnotation(w http.ResponseWriter, r *http.Request) {
	songID := r.PathValue("id")
	var ann model.Annotation
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&ann); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error())
		return
	}
	ann.SongID = songID
	if strings.TrimSpace(ann.Body) == "" {
		writeError(w, http.StatusBadRequest, "annotation body is required")
		return
	}
	switch ann.Layer {
	case "", "author", "personal", "comment":
	default:
		writeError(w, http.StatusBadRequest, "layer must be author, personal, or comment")
		return
	}

	saved, err := s.Store.CreateAnnotation(r.Context(), &ann)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, saved)
}

func (s *Server) handleDeleteAnnotation(w http.ResponseWriter, r *http.Request) {
	songID := r.PathValue("id")
	annID := r.PathValue("annId")
	err := s.Store.DeleteAnnotation(r.Context(), songID, annID)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "annotation not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleListPatches(w http.ResponseWriter, r *http.Request) {
	songID := r.PathValue("id")
	items, err := s.Store.ListPatches(r.Context(), songID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleCreatePatch(w http.ResponseWriter, r *http.Request) {
	songID := r.PathValue("id")
	var patch model.MeasurePatch
	if err := json.NewDecoder(io.LimitReader(r.Body, 5<<20)).Decode(&patch); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error())
		return
	}
	patch.SongID = songID
	if strings.TrimSpace(patch.Summary) == "" {
		writeError(w, http.StatusBadRequest, "patch summary is required")
		return
	}
	switch patch.Status {
	case "", "pending", "applied", "declined":
	default:
		writeError(w, http.StatusBadRequest, "status must be pending, applied, or declined")
		return
	}

	saved, err := s.Store.CreatePatch(r.Context(), &patch)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, saved)
}

type updatePatchStatusRequest struct {
	Status string `json:"status"`
}

func (s *Server) handleUpdatePatchStatus(w http.ResponseWriter, r *http.Request) {
	songID := r.PathValue("id")
	patchID := r.PathValue("patchId")

	var req updatePatchStatusRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error())
		return
	}
	req.Status = strings.ToLower(strings.TrimSpace(req.Status))
	if req.Status != "applied" && req.Status != "declined" {
		writeError(w, http.StatusBadRequest, "status must be applied or declined")
		return
	}

	patch, err := s.Store.GetPatch(r.Context(), songID, patchID)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "patch not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	if req.Status == "applied" {
		var afterMeasures []model.Measure
		if err := json.Unmarshal([]byte(patch.AfterJSON), &afterMeasures); err != nil {
			writeError(w, http.StatusBadRequest, "invalid patch afterJson measures: "+err.Error())
			return
		}

		song, err := s.Store.GetSong(r.Context(), songID)
		if errors.Is(err, db.ErrNotFound) {
			writeError(w, http.StatusNotFound, "song not found")
			return
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}

		byIndex := make(map[int]model.Measure, len(afterMeasures))
		for _, m := range afterMeasures {
			byIndex[m.Index] = m
		}

		for si := range song.Sections {
			for mi := range song.Sections[si].Measures {
				idx := song.Sections[si].Measures[mi].Index
				if replacement, ok := byIndex[idx]; ok {
					song.Sections[si].Measures[mi] = replacement
				}
			}
		}

		if _, err := s.Store.SaveSong(r.Context(), song); err != nil {
			writeError(w, http.StatusInternalServerError, "save patched song: "+err.Error())
			return
		}
	}

	updated, err := s.Store.UpdatePatchStatus(r.Context(), songID, patchID, req.Status)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "patch not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, updated)
}
