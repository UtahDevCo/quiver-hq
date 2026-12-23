package api

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strings"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func emptyLibraryPrefs() *model.UserLibraryPrefs {
	return &model.UserLibraryPrefs{
		FavoriteSongIDs: []string{},
		Folders:         []model.SongFolder{},
	}
}

func dedupeStrings(in []string) []string {
	out := make([]string, 0, len(in))
	seen := make(map[string]struct{}, len(in))
	for _, raw := range in {
		v := strings.TrimSpace(raw)
		if v == "" {
			continue
		}
		if _, ok := seen[v]; ok {
			continue
		}
		seen[v] = struct{}{}
		out = append(out, v)
	}
	return out
}

func normalizeLibraryPrefs(in *model.UserLibraryPrefs) *model.UserLibraryPrefs {
	if in == nil {
		return emptyLibraryPrefs()
	}
	out := &model.UserLibraryPrefs{
		FavoriteSongIDs: dedupeStrings(in.FavoriteSongIDs),
		Folders:         make([]model.SongFolder, 0, len(in.Folders)),
		UpdatedAt:       in.UpdatedAt,
	}
	for _, f := range in.Folders {
		name := strings.TrimSpace(f.Name)
		if name == "" {
			continue
		}
		out.Folders = append(out.Folders, model.SongFolder{
			ID:        strings.TrimSpace(f.ID),
			Name:      name,
			Color:     strings.TrimSpace(f.Color),
			SongIDs:   dedupeStrings(f.SongIDs),
			CreatedAt: strings.TrimSpace(f.CreatedAt),
		})
	}
	return out
}

func (s *Server) handleGetLibraryPrefs(w http.ResponseWriter, r *http.Request) {
	if s.Mode == "saas" {
		uid := authUIDFromContext(r.Context())
		if uid == "" {
			writeJSON(w, http.StatusOK, emptyLibraryPrefs())
			return
		}
		if s.LibraryStore != nil {
			prefs, err := s.LibraryStore.GetLibraryPrefs(r.Context(), uid)
			if err == nil && prefs != nil {
				writeJSON(w, http.StatusOK, prefs)
				return
			}
			if err != nil {
				log.Printf("saas: firestore GetLibraryPrefs fallback to sqlite for uid=%s: %v", uid, err)
			}
		}
		prefs, err := s.Store.GetUserLibraryPrefs(r.Context(), uid)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to load library preferences: "+err.Error())
			return
		}
		writeJSON(w, http.StatusOK, prefs)
		return
	}

	prefs, err := s.Store.GetUserLibraryPrefs(r.Context(), "local")
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load library preferences: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, prefs)
}

func (s *Server) handleUpdateLibraryPrefs(w http.ResponseWriter, r *http.Request) {
	uid, ok := s.requireSaaSAuth(w, r)
	if !ok {
		return
	}

	var incoming model.UserLibraryPrefs
	if err := json.NewDecoder(io.LimitReader(r.Body, 2<<20)).Decode(&incoming); err != nil {
		writeError(w, http.StatusBadRequest, "invalid library preferences payload: "+err.Error())
		return
	}

	normalized := normalizeLibraryPrefs(&incoming)
	saved, err := s.Store.SaveUserLibraryPrefs(r.Context(), uid, normalized)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save library preferences: "+err.Error())
		return
	}

	if s.Mode == "saas" && s.LibraryStore != nil {
		if err := s.LibraryStore.SaveLibraryPrefs(r.Context(), uid, saved); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to sync library preferences to firestore: "+err.Error())
			return
		}
	}

	writeJSON(w, http.StatusOK, saved)
}
