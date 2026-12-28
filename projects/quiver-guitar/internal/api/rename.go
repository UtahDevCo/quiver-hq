package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strings"

	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
)

const (
	unknownArtist = "Unknown Artist"
	maxNameLength = 200
)

// handleRenameSong changes the title and artist and leaves the notes alone, so the song list
// can rename a song without loading it.
func (s *Server) handleRenameSong(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireSaaSAuth(w, r); !ok {
		return
	}
	var req struct {
		Title  string `json:"title"`
		Artist string `json:"artist"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error())
		return
	}
	title, artist := strings.TrimSpace(req.Title), strings.TrimSpace(req.Artist)
	if title == "" {
		writeError(w, http.StatusBadRequest, "Give the song a name.")
		return
	}
	if len([]rune(title)) > maxNameLength || len([]rune(artist)) > maxNameLength {
		writeError(w, http.StatusBadRequest, "Names can be up to 200 characters.")
		return
	}
	if artist == "" {
		artist = unknownArtist
	}

	song, err := s.Store.GetSong(r.Context(), r.PathValue("id"))
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "song not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	before := songDedupeKey(song.Title, song.Artist)
	song.Title, song.Artist = title, artist
	saved, err := s.Store.SaveSong(r.Context(), song)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := s.renameInSongbook(r.Context(), saved, before); err != nil {
		log.Printf("rename: update songbook contents: %v", err)
	}
	writeJSON(w, http.StatusOK, saved)
}

// renameInSongbook keeps the book's contents in step. Adding from a book finds songs you already
// have by name, so an old name there would bring in a second copy.
func (s *Server) renameInSongbook(ctx context.Context, song *model.SongAST, before string) error {
	if song.SourceDocument == nil || song.SourceDocument.BookID == "" {
		return nil
	}
	book, err := s.Store.GetSongbook(ctx, song.SourceDocument.BookID)
	if errors.Is(err, db.ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	changed := false
	for i, entry := range book.TOC {
		artist := entry.Artist
		if artist == "" {
			artist = unknownArtist
		}
		if songDedupeKey(entry.Title, artist) == before {
			book.TOC[i].Title, book.TOC[i].Artist = song.Title, song.Artist
			changed = true
		}
	}
	if !changed {
		return nil
	}
	_, err = s.Store.SaveSongbook(ctx, book)
	return err
}
