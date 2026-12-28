package api

import (
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

func TestRenameASong(t *testing.T) {
	ts, store := setupTestServer(t)
	song, err := store.GetSong(t.Context(), "fixture-song")
	if err != nil {
		t.Fatal(err)
	}
	other := model.SongbookTOCEntry{Title: "Another", Artist: "Someone", StartPage: 3, EndPage: 4}
	if _, err := store.SaveSongbook(t.Context(), &model.Songbook{ID: "book", TOC: []model.SongbookTOCEntry{
		{Title: song.Title, Artist: song.Artist, StartPage: 1, EndPage: 2}, other,
	}}); err != nil {
		t.Fatal(err)
	}
	song.SourceDocument = &model.SourceDocument{Kind: "pdf", BookID: "book"}
	if song, err = store.SaveSong(t.Context(), song); err != nil {
		t.Fatal(err)
	}

	rename := func(id, body string) (int, []byte) {
		return call(t, ts, "", http.MethodPatch, "/api/songs/"+id, "application/json", strings.NewReader(body))
	}
	status, raw := rename("fixture-song", `{"title":"  New name ","artist":" New artist "}`)
	if status != http.StatusOK {
		t.Fatalf("rename: %d %s", status, raw)
	}
	var got model.SongAST
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	want := *song
	want.Title, want.Artist, want.UpdatedAt = "New name", "New artist", got.UpdatedAt
	if !reflect.DeepEqual(got, want) {
		t.Errorf("more than the names changed:\n got %+v\nwant %+v", got, want)
	}
	if found, err := store.ListSongs(t.Context(), "New artist"); err != nil || len(found) != 1 || found[0].Title != "New name" {
		t.Errorf("search: %+v %v", found, err)
	}
	book, err := store.GetSongbook(t.Context(), "book")
	if err != nil {
		t.Fatal(err)
	}
	contents := []model.SongbookTOCEntry{{Title: "New name", Artist: "New artist", StartPage: 1, EndPage: 2}, other}
	if !reflect.DeepEqual(book.TOC, contents) {
		t.Errorf("contents: %+v", book.TOC)
	}

	if status, raw := rename("fixture-song", `{"title":"New name","artist":""}`); status != http.StatusOK || !strings.Contains(string(raw), `"artist":"Unknown Artist"`) {
		t.Errorf("no artist: %d", status)
	}
	if status, _ := rename("fixture-song", `{"title":"  ","artist":"A"}`); status != http.StatusBadRequest {
		t.Errorf("no title: %d", status)
	}
	if status, _ := rename("fixture-song", `{"title":"`+strings.Repeat("a", 201)+`"}`); status != http.StatusBadRequest {
		t.Errorf("long title: %d", status)
	}
	if status, _ := rename("nope", `{"title":"A"}`); status != http.StatusNotFound {
		t.Errorf("missing song: %d", status)
	}
}
