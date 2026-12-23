package db

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/quiver-hq/quiver-guitar/internal/model"
	"github.com/quiver-hq/quiver-guitar/internal/seeddata"
	"github.com/quiver-hq/quiver-guitar/internal/testsong"
)

func openTestStore(t *testing.T) *Store {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "test.db")
	store, err := Open(dbPath)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })
	return store
}

func TestAutoSeedAndFTS5Search(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()

	// Default Eb Standard profile
	profile, err := store.GetProfile(ctx)
	if err != nil {
		t.Fatalf("GetProfile: %v", err)
	}
	if profile.Name != "My Acoustic (Eb Standard)" || profile.TuningID != "eb-standard" || profile.DefaultCapoMode != "compensate" {
		t.Fatalf("unexpected default profile: %+v", profile)
	}
	wantStrings := []int{39, 44, 49, 54, 58, 63}
	for i, s := range wantStrings {
		if profile.Strings[i] != s {
			t.Fatalf("profile.Strings[%d]=%d, want %d", i, profile.Strings[i], s)
		}
	}

	if _, err := store.SaveSong(ctx, testsong.Song()); err != nil {
		t.Fatalf("SaveSong: %v", err)
	}

	// FTS5 queries across title, artist, arranger, lyrics, chords
	for _, q := range []string{"Fixture", "Test Players", "lantern", "Tern"} {
		results, err := store.ListSongs(ctx, q)
		if err != nil {
			t.Fatalf("ListSongs(%q): %v", q, err)
		}
		if len(results) != 1 || results[0].ID != "fixture-song" {
			t.Fatalf("ListSongs(%q) = %+v, want [fixture-song]", q, results)
		}
	}
}

func TestSongCRUDAndFTSSync(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()

	song := &model.SongAST{
		ID:            "blackbird-beatles",
		Title:         "Blackbird",
		Artist:        "The Beatles",
		Tempo:         94,
		TimeSignature: model.TimeSignature{Numerator: 4, Denominator: 4},
		KeySignature:  "G",
		Tuning:        model.StandardTunings["e-standard"],
		Sections: []model.Section{
			{
				ID:   "v1",
				Name: "Verse 1",
				Measures: []model.Measure{
					{
						Index: 0,
						Chord: "G",
						Beats: []model.Beat{
							{Duration: 4, Lyric: "singing", Notes: []model.Note{{String: 6, Fret: 3}}},
						},
					},
				},
			},
		},
	}

	if _, err := store.SaveSong(ctx, song); err != nil {
		t.Fatalf("SaveSong: %v", err)
	}

	res, err := store.ListSongs(ctx, "singing")
	if err != nil || len(res) != 1 || res[0].ID != "blackbird-beatles" {
		t.Fatalf("FTS search before update failed: res=%+v err=%v", res, err)
	}

	// Update lyric and verify FTS index updates
	song.Sections[0].Measures[0].Beats[0].Lyric = "brokenwings"
	if _, err := store.SaveSong(ctx, song); err != nil {
		t.Fatalf("SaveSong update: %v", err)
	}

	oldRes, err := store.ListSongs(ctx, "singing")
	if err != nil || len(oldRes) != 0 {
		t.Fatalf("expected old lyric removed from FTS, got %+v err=%v", oldRes, err)
	}
	newRes, err := store.ListSongs(ctx, "brokenwings")
	if err != nil || len(newRes) != 1 || newRes[0].ID != "blackbird-beatles" {
		t.Fatalf("expected new lyric in FTS, got %+v err=%v", newRes, err)
	}

	// Delete song and verify FTS cleanup
	if err := store.DeleteSong(ctx, "blackbird-beatles"); err != nil {
		t.Fatalf("DeleteSong: %v", err)
	}
	afterDel, err := store.ListSongs(ctx, "brokenwings")
	if err != nil || len(afterDel) != 0 {
		t.Fatalf("expected deleted song removed from FTS, got %+v err=%v", afterDel, err)
	}
}

func TestVoicingChecksumValidation(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()

	// Valid G major in E standard: [40+3, 45+2, 50+0, 55+0, 59+0, 64+3] = [43, 47, 50, 55, 59, 67]
	valid := &model.Voicing{
		Name:         "Open G",
		Chord:        "G",
		TuningID:     "e-standard",
		Source:       "mel-bay",
		Frets:        []int{3, 2, 0, 0, 0, 3},
		ExpectedMIDI: []int{43, 47, 50, 55, 59, 67},
	}
	if _, err := store.SaveVoicing(ctx, valid); err != nil {
		t.Fatalf("SaveVoicing(valid): %v", err)
	}

	// Invalid checksum: high E fret 3 should be 67, not 68
	invalid := &model.Voicing{
		Name:         "Bad G",
		Chord:        "G",
		TuningID:     "e-standard",
		Frets:        []int{3, 2, 0, 0, 0, 3},
		ExpectedMIDI: []int{43, 47, 50, 55, 59, 68},
	}
	if _, err := store.SaveVoicing(ctx, invalid); err == nil {
		t.Fatalf("expected checksum error for invalid voicing, got nil")
	}

	// Invalid note MIDI checksum
	invalidNote := &model.Voicing{
		Name:     "Bad Note MIDI",
		Chord:    "Em",
		TuningID: "e-standard",
		Notes: []model.Note{
			{String: 6, Fret: 0, MIDI: 40},
			{String: 5, Fret: 2, MIDI: 48}, // should be 45+2=47
		},
	}
	if _, err := store.SaveVoicing(ctx, invalidNote); err == nil {
		t.Fatalf("expected checksum error for invalid note MIDI, got nil")
	}

	list, err := store.ListVoicings(ctx, "G", "e-standard")
	if err != nil || len(list) != 1 {
		t.Fatalf("ListVoicings = %+v, err=%v", list, err)
	}
}

func TestLibrarySeedsRespectTheOwner(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "vault.db")
	store, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	seeds, err := seeddata.Songs()
	if err != nil {
		t.Fatalf("Songs: %v", err)
	}
	if len(seeds) < 20 {
		t.Fatalf("library has %d songs, want at least 20", len(seeds))
	}
	removed, edited := seeds[0].Song.ID, seeds[1].Song.ID
	if err := store.DeleteSong(ctx, removed); err != nil {
		t.Fatalf("DeleteSong: %v", err)
	}
	song, err := store.GetSong(ctx, edited)
	if err != nil {
		t.Fatalf("GetSong: %v", err)
	}
	song.Title = "My version"
	if _, err := store.SaveSong(ctx, song); err != nil {
		t.Fatalf("SaveSong: %v", err)
	}
	if err := store.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}

	reopened, err := Open(path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer reopened.Close()
	if _, err := reopened.GetSong(ctx, removed); !errors.Is(err, ErrNotFound) {
		t.Fatalf("deleted library song came back: %v", err)
	}
	got, err := reopened.GetSong(ctx, edited)
	if err != nil || got.Title != "My version" {
		t.Fatalf("edited library song was overwritten: %v %v", got, err)
	}
}
