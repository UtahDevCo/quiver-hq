package db

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/quiver-hq/quiver-guitar/internal/model"
	"github.com/quiver-hq/quiver-guitar/internal/pdfomr"
	"github.com/quiver-hq/quiver-guitar/internal/seeddata"
)

// SeedDefaults adds the default guitar profile and the embedded public domain songs.
func (s *Store) SeedDefaults(ctx context.Context, profile model.GuitarProfile) error {
	var profileCount int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM guitar_profiles WHERE id = 'default'`).Scan(&profileCount); err != nil {
		return fmt.Errorf("check default profile: %w", err)
	}
	if profileCount == 0 {
		if _, err := s.SaveProfile(ctx, &profile); err != nil {
			return fmt.Errorf("seed default profile: %w", err)
		}
	}
	if err := s.seedLibrary(ctx); err != nil {
		return fmt.Errorf("seed library: %w", err)
	}
	if err := s.RefreshPopAcousticDefaults(ctx); err != nil {
		return fmt.Errorf("refresh pop acoustic defaults: %w", err)
	}
	if err := s.CleanPlaceholderImportedScores(ctx); err != nil {
		return fmt.Errorf("clean placeholder imported scores: %w", err)
	}
	return nil
}

// seedLibrary inserts songs this vault has never seen and refreshes ones whose embedded
// copy changed. A song the user edited or deleted is left alone.
func (s *Store) seedLibrary(ctx context.Context) error {
	songs, err := seeddata.Songs()
	if err != nil {
		return err
	}
	for _, seed := range songs {
		var hash, seededAt string
		err := s.db.QueryRowContext(ctx, `SELECT content_hash, song_updated_at FROM library_seeds WHERE song_id = ?`, seed.Song.ID).Scan(&hash, &seededAt)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err == nil {
			if hash == seed.Hash {
				continue
			}
			current, getErr := s.GetSong(ctx, seed.Song.ID)
			if errors.Is(getErr, ErrNotFound) || (getErr == nil && current.UpdatedAt != seededAt) {
				continue
			}
			if getErr != nil {
				return getErr
			}
		}
		song := seed.Song
		saved, err := s.SaveSong(ctx, &song)
		if err != nil {
			return fmt.Errorf("save %s: %w", song.ID, err)
		}
		if _, err := s.db.ExecContext(ctx, `
			INSERT INTO library_seeds (song_id, content_hash, song_updated_at) VALUES (?, ?, ?)
			ON CONFLICT(song_id) DO UPDATE SET content_hash = excluded.content_hash, song_updated_at = excluded.song_updated_at
		`, saved.ID, seed.Hash, saved.UpdatedAt); err != nil {
			return err
		}
	}
	return nil
}

// CleanPlaceholderImportedScores strips the old synthetic "Imported Score" placeholder
// arpeggio section from previously split songbook tracks that were never transcribed.
func (s *Store) CleanPlaceholderImportedScores(ctx context.Context) error {
	summaries, err := s.ListSongs(ctx, "")
	if err != nil {
		return fmt.Errorf("list songs: %w", err)
	}
	for _, sum := range summaries {
		if sum.PublicDomain {
			continue
		}
		song, err := s.GetSong(ctx, sum.ID)
		if err != nil {
			continue
		}
		if song.TranscriptionUsage == nil &&
			len(song.Sections) == 1 &&
			song.Sections[0].Name == "Imported Score" {
			song.Sections = []model.Section{}
			if _, err := s.SaveSong(ctx, song); err != nil {
				return fmt.Errorf("clean placeholder song %s: %w", song.ID, err)
			}
		}
	}
	return nil
}

// RefreshPopAcousticDefaults scans existing songs in SQLite and upgrades any
// Pop Standards for Fingerstyle Guitar tracks that still carry the old
// placeholder defaults (tempo 96, key C, capo 0) to their accurate metadata.
func (s *Store) RefreshPopAcousticDefaults(ctx context.Context) error {
	summaries, err := s.ListSongs(ctx, "")
	if err != nil {
		return fmt.Errorf("list songs: %w", err)
	}
	for _, sum := range summaries {
		if sum.PublicDomain {
			continue
		}
		if (sum.Tempo != 96 && sum.Tempo != 92) || sum.KeySignature != "C" || sum.Capo != 0 {
			continue
		}
		meta, ok := pdfomr.LookupPopAcousticMetadata(sum.Title)
		if !ok {
			continue
		}
		song, err := s.GetSong(ctx, sum.ID)
		if err != nil {
			return fmt.Errorf("load song %s: %w", sum.ID, err)
		}
		if (song.Tempo != 96 && song.Tempo != 92) || song.KeySignature != "C" || song.Capo != 0 {
			continue
		}
		if meta.KeySignature != "" {
			song.KeySignature = meta.KeySignature
		}
		if meta.Tempo > 0 {
			song.Tempo = meta.Tempo
		}
		song.Capo = meta.Capo
		if meta.TuningID != "" {
			if tuning, ok := model.StandardTunings[meta.TuningID]; ok {
				song.Tuning = tuning
			}
		}
		if _, err := s.SaveSong(ctx, song); err != nil {
			return fmt.Errorf("save refreshed song %s: %w", song.ID, err)
		}
	}
	return nil
}
