package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/quiver-hq/quiver-guitar/internal/model"
	_ "modernc.org/sqlite"
)

var ErrNotFound = errors.New("not found")

// Store wraps the SQLite vault database.
type Store struct {
	db *sql.DB
}

// Open opens a personal library on the owner's own machine.
func Open(dbPath string) (*Store, error) {
	return open(dbPath, model.DefaultGuitarProfile())
}

// OpenShared opens a library on the hosted app: the public one, or one user's vault.
func OpenShared(dbPath string) (*Store, error) {
	return open(dbPath, model.StandardGuitarProfile())
}

func open(dbPath string, defaultProfile model.GuitarProfile) (*Store, error) {
	if dbPath != ":memory:" && !strings.HasPrefix(dbPath, "file:") {
		dir := filepath.Dir(dbPath)
		if dir != "" && dir != "." {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				return nil, fmt.Errorf("create db dir: %w", err)
			}
		}
	}

	sqlDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	sqlDB.SetMaxOpenConns(1)

	s := &Store{db: sqlDB}
	ctx := context.Background()
	if err := s.initSchema(ctx); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}
	if err := s.SeedDefaults(ctx, defaultProfile); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}
	return s, nil
}

// Close closes the underlying SQLite database connection.
func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

// SnapshotTo writes a consistent copy of the database to a new file.
func (s *Store) SnapshotTo(path string) error {
	_, err := s.db.Exec(`VACUUM INTO ?`, path)
	return err
}

func (s *Store) initSchema(ctx context.Context) error {
	pragmas := []string{
		"PRAGMA journal_mode=WAL;",
		"PRAGMA foreign_keys=ON;",
		"PRAGMA busy_timeout=5000;",
	}
	for _, p := range pragmas {
		if _, err := s.db.ExecContext(ctx, p); err != nil {
			return fmt.Errorf("exec %s: %w", p, err)
		}
	}

	stmts := []string{
		`CREATE TABLE IF NOT EXISTS songs (
			id TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			artist TEXT NOT NULL,
			arranger TEXT NOT NULL DEFAULT '',
			key_signature TEXT NOT NULL DEFAULT '',
			tuning_name TEXT NOT NULL DEFAULT '',
			capo INTEGER NOT NULL DEFAULT 0,
			tempo REAL NOT NULL DEFAULT 120,
			payload_json TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);`,
		`CREATE VIRTUAL TABLE IF NOT EXISTS songs_fts USING fts5(
			song_id UNINDEXED,
			title,
			artist,
			arranger,
			lyrics,
			chords
		);`,
		`CREATE TABLE IF NOT EXISTS guitar_profiles (
			id TEXT PRIMARY KEY,
			payload_json TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS voicings (
			id TEXT PRIMARY KEY,
			chord TEXT NOT NULL,
			tuning_id TEXT NOT NULL,
			source TEXT NOT NULL DEFAULT '',
			payload_json TEXT NOT NULL,
			created_at TEXT NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_voicings_chord_tuning ON voicings(chord, tuning_id);`,
		`CREATE TABLE IF NOT EXISTS annotations (
			id TEXT PRIMARY KEY,
			song_id TEXT NOT NULL,
			layer TEXT NOT NULL,
			payload_json TEXT NOT NULL,
			created_at TEXT NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_annotations_song_id ON annotations(song_id);`,
		`CREATE TABLE IF NOT EXISTS measure_patches (
			id TEXT PRIMARY KEY,
			song_id TEXT NOT NULL,
			status TEXT NOT NULL,
			payload_json TEXT NOT NULL,
			created_at TEXT NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_measure_patches_song_id ON measure_patches(song_id);`,
		`CREATE TABLE IF NOT EXISTS shares (
			id TEXT PRIMARY KEY,
			song_id TEXT NOT NULL DEFAULT '',
			mode TEXT NOT NULL,
			encrypted_blob TEXT NOT NULL DEFAULT '',
			payload_json TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS singalongs (
			code TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			song_ids_json TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS transcribed_lines (
			song_id TEXT NOT NULL,
			key TEXT NOT NULL,
			payload_json TEXT NOT NULL,
			PRIMARY KEY (song_id, key)
		);`,
		`CREATE TABLE IF NOT EXISTS songbooks (
			id TEXT PRIMARY KEY,
			filename TEXT NOT NULL,
			title TEXT NOT NULL,
			page_count INTEGER NOT NULL DEFAULT 0,
			payload_json TEXT NOT NULL,
			created_at TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS pdf_strips (
			id TEXT PRIMARY KEY,
			song_id TEXT NOT NULL,
			measure_start INTEGER NOT NULL,
			measure_end INTEGER NOT NULL,
			page_num INTEGER NOT NULL DEFAULT 1,
			image_url TEXT NOT NULL,
			confidence REAL NOT NULL DEFAULT 1.0,
			status TEXT NOT NULL DEFAULT 'verified',
			payload_json TEXT NOT NULL,
			created_at TEXT NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_pdf_strips_song_id ON pdf_strips(song_id);`,
		`CREATE TABLE IF NOT EXISTS measure_mastery (
			song_id TEXT NOT NULL,
			measure_index INTEGER NOT NULL,
			ease_factor REAL NOT NULL,
			interval_days REAL NOT NULL,
			repetitions INTEGER NOT NULL,
			accuracy_ema REAL NOT NULL,
			max_clean_bpm REAL NOT NULL,
			last_practiced_at TEXT NOT NULL,
			next_review_at TEXT NOT NULL,
			PRIMARY KEY (song_id, measure_index)
		);`,
		`CREATE INDEX IF NOT EXISTS idx_measure_mastery_next_review ON measure_mastery(next_review_at);`,
		`CREATE TABLE IF NOT EXISTS practice_sessions (
			id TEXT PRIMARY KEY,
			song_id TEXT NOT NULL,
			mode TEXT NOT NULL,
			bar_start INTEGER NOT NULL,
			bar_end INTEGER NOT NULL,
			tempo_pct INTEGER NOT NULL,
			accuracy REAL NOT NULL,
			timing_drift_ms REAL NOT NULL,
			switches_per_min INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_practice_sessions_song_id ON practice_sessions(song_id, created_at DESC);`,
		`CREATE TABLE IF NOT EXISTS app_settings (
			key TEXT PRIMARY KEY,
			value TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS transcription_runs (
			id TEXT PRIMARY KEY,
			song_id TEXT NOT NULL,
			model TEXT NOT NULL,
			status TEXT NOT NULL,
			pages_processed INTEGER NOT NULL DEFAULT 0,
			measure_count INTEGER NOT NULL DEFAULT 0,
			input_tokens INTEGER NOT NULL DEFAULT 0,
			output_tokens INTEGER NOT NULL DEFAULT 0,
			total_tokens INTEGER NOT NULL DEFAULT 0,
			estimated_cost_usd REAL NOT NULL DEFAULT 0,
			duration_ms INTEGER NOT NULL DEFAULT 0,
			error_message TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_transcription_runs_song_id ON transcription_runs(song_id, created_at DESC);`,
		`CREATE TABLE IF NOT EXISTS library_seeds (
			song_id TEXT PRIMARY KEY,
			content_hash TEXT NOT NULL,
			song_updated_at TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS user_library_prefs (
			user_id TEXT PRIMARY KEY,
			payload_json TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);`,
	}

	for _, stmt := range stmts {
		if _, err := s.db.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("init schema: %w", err)
		}
	}
	return nil
}

// ExtractSearchText pulls lyrics and unique chord symbols from a SongAST for FTS5 indexing.
func ExtractSearchText(song *model.SongAST) (lyrics string, chords string) {
	var lyricParts []string
	var pendingSyllable strings.Builder

	flushPending := func() {
		if pendingSyllable.Len() > 0 {
			lyricParts = append(lyricParts, pendingSyllable.String())
			pendingSyllable.Reset()
		}
	}

	appendToken := func(tok string) {
		tok = strings.TrimSpace(tok)
		if tok == "" {
			return
		}
		if strings.HasSuffix(tok, "-") {
			pendingSyllable.WriteString(strings.TrimSuffix(tok, "-"))
			return
		}
		if pendingSyllable.Len() > 0 {
			pendingSyllable.WriteString(tok)
			flushPending()
			return
		}
		lyricParts = append(lyricParts, tok)
	}

	seenChords := make(map[string]struct{})
	var chordList []string
	addChord := func(c string) {
		c = strings.TrimSpace(c)
		if c == "" {
			return
		}
		if _, ok := seenChords[c]; !ok {
			seenChords[c] = struct{}{}
			chordList = append(chordList, c)
		}
	}

	for _, sec := range song.Sections {
		for _, m := range sec.Measures {
			addChord(m.Chord)
			for _, lp := range m.Lyrics {
				appendToken(lp.Text)
			}
			for _, b := range m.Beats {
				addChord(b.Chord)
				appendToken(b.Lyric)
			}
		}
	}
	flushPending()

	return strings.Join(lyricParts, " "), strings.Join(chordList, " ")
}

func buildFTSQuery(raw string) string {
	fields := strings.Fields(raw)
	if len(fields) == 0 {
		return ""
	}
	terms := make([]string, 0, len(fields))
	for _, f := range fields {
		cleaned := strings.ReplaceAll(f, `"`, "")
		if cleaned == "" {
			continue
		}
		terms = append(terms, `"`+cleaned+`"*`)
	}
	return strings.Join(terms, " ")
}

// SaveSong inserts or updates a song and keeps songs_fts synchronized.
func (s *Store) SaveSong(ctx context.Context, song *model.SongAST) (*model.SongAST, error) {
	now := time.Now().UTC().Format(time.RFC3339)
	if song.ID == "" {
		song.ID = uuid.NewString()
	}
	if song.CreatedAt == "" {
		song.CreatedAt = now
	}
	song.UpdatedAt = now
	if song.SyncPoints == nil {
		song.SyncPoints = []model.SyncPoint{}
	}
	if song.VoicingOverrides == nil {
		song.VoicingOverrides = map[string]model.Voicing{}
	}
	if song.Sections == nil {
		song.Sections = []model.Section{}
	}

	payload, err := json.Marshal(song)
	if err != nil {
		return nil, fmt.Errorf("marshal song: %w", err)
	}

	lyrics, chords := ExtractSearchText(song)

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	_, err = tx.ExecContext(ctx, `
		INSERT INTO songs (id, title, artist, arranger, key_signature, tuning_name, capo, tempo, payload_json, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			title = excluded.title,
			artist = excluded.artist,
			arranger = excluded.arranger,
			key_signature = excluded.key_signature,
			tuning_name = excluded.tuning_name,
			capo = excluded.capo,
			tempo = excluded.tempo,
			payload_json = excluded.payload_json,
			updated_at = excluded.updated_at
	`, song.ID, song.Title, song.Artist, song.Arranger, song.KeySignature, song.Tuning.Name, song.Capo, song.Tempo, string(payload), song.CreatedAt, song.UpdatedAt)
	if err != nil {
		return nil, fmt.Errorf("upsert song: %w", err)
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM songs_fts WHERE song_id = ?`, song.ID); err != nil {
		return nil, fmt.Errorf("delete old fts: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO songs_fts (song_id, title, artist, arranger, lyrics, chords)
		VALUES (?, ?, ?, ?, ?, ?)
	`, song.ID, song.Title, song.Artist, song.Arranger, lyrics, chords); err != nil {
		return nil, fmt.Errorf("insert fts: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return song, nil
}

// GetSong retrieves a full SongAST by ID.
func (s *Store) GetSong(ctx context.Context, id string) (*model.SongAST, error) {
	var payload string
	err := s.db.QueryRowContext(ctx, `SELECT payload_json FROM songs WHERE id = ?`, id).Scan(&payload)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	var song model.SongAST
	if err := json.Unmarshal([]byte(payload), &song); err != nil {
		return nil, fmt.Errorf("unmarshal song: %w", err)
	}
	return &song, nil
}

// ListSongs returns SongSummary items, optionally filtered via FTS5 search.
func (s *Store) ListSongs(ctx context.Context, query string) ([]model.SongSummary, error) {
	ftsQuery := buildFTSQuery(query)
	var rows *sql.Rows
	var err error
	if ftsQuery == "" {
		rows, err = s.db.QueryContext(ctx, `
			SELECT id, title, artist, arranger, tempo, key_signature, tuning_name, capo, updated_at, payload_json
			FROM songs
			ORDER BY updated_at DESC, title ASC
		`)
	} else {
		rows, err = s.db.QueryContext(ctx, `
			SELECT s.id, s.title, s.artist, s.arranger, s.tempo, s.key_signature, s.tuning_name, s.capo, s.updated_at, s.payload_json
			FROM songs s
			INNER JOIN songs_fts f ON s.id = f.song_id
			WHERE songs_fts MATCH ?
			ORDER BY rank, s.updated_at DESC
		`, ftsQuery)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	summaries := []model.SongSummary{}
	for rows.Next() {
		var sum model.SongSummary
		var payload string
		if err := rows.Scan(&sum.ID, &sum.Title, &sum.Artist, &sum.Arranger, &sum.Tempo, &sum.KeySignature, &sum.TuningName, &sum.Capo, &sum.UpdatedAt, &payload); err != nil {
			return nil, err
		}
		var song model.SongAST
		if err := json.Unmarshal([]byte(payload), &song); err != nil {
			return nil, fmt.Errorf("unmarshal song %s: %w", sum.ID, err)
		}
		for _, sec := range song.Sections {
			sum.Bars += len(sec.Measures)
		}
		sum.PublicDomain = song.Rights != nil
		sum.HasWords = hasWords(&song)
		summaries = append(summaries, sum)
	}
	return summaries, rows.Err()
}

// DeleteSong removes a song, its FTS5 entry, and associated annotations/patches.
func (s *Store) DeleteSong(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.ExecContext(ctx, `DELETE FROM songs WHERE id = ?`, id)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM songs_fts WHERE song_id = ?`, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM transcribed_lines WHERE song_id = ?`, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM annotations WHERE song_id = ?`, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM measure_patches WHERE song_id = ?`, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM pdf_strips WHERE song_id = ?`, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM measure_mastery WHERE song_id = ?`, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM practice_sessions WHERE song_id = ?`, id); err != nil {
		return err
	}

	return tx.Commit()
}

// GetProfile returns the default guitar profile.
func (s *Store) GetProfile(ctx context.Context) (*model.GuitarProfile, error) {
	var payload string
	err := s.db.QueryRowContext(ctx, `SELECT payload_json FROM guitar_profiles WHERE id = 'default'`).Scan(&payload)
	if errors.Is(err, sql.ErrNoRows) {
		p := model.DefaultGuitarProfile()
		return &p, nil
	}
	if err != nil {
		return nil, err
	}
	var p model.GuitarProfile
	if err := json.Unmarshal([]byte(payload), &p); err != nil {
		return nil, err
	}
	return &p, nil
}

// SaveProfile saves the default guitar profile.
func (s *Store) SaveProfile(ctx context.Context, p *model.GuitarProfile) (*model.GuitarProfile, error) {
	if p.ID == "" {
		p.ID = "default"
	}
	now := time.Now().UTC().Format(time.RFC3339)
	payload, err := json.Marshal(p)
	if err != nil {
		return nil, err
	}
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO guitar_profiles (id, payload_json, updated_at)
		VALUES (?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			payload_json = excluded.payload_json,
			updated_at = excluded.updated_at
	`, p.ID, string(payload), now)
	if err != nil {
		return nil, err
	}
	return p, nil
}

// SaveVoicing validates and inserts or updates a chord voicing.
func (s *Store) SaveVoicing(ctx context.Context, v *model.Voicing) (*model.Voicing, error) {
	if err := model.ValidateVoicing(v); err != nil {
		return nil, err
	}
	if v.ID == "" {
		v.ID = uuid.NewString()
	}
	if v.CreatedAt == "" {
		v.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	}
	payload, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO voicings (id, chord, tuning_id, source, payload_json, created_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			chord = excluded.chord,
			tuning_id = excluded.tuning_id,
			source = excluded.source,
			payload_json = excluded.payload_json
	`, v.ID, v.Chord, v.TuningID, v.Source, string(payload), v.CreatedAt)
	if err != nil {
		return nil, err
	}
	return v, nil
}

// ListVoicings returns voicings filtered by optional chord and tuning_id.
func (s *Store) ListVoicings(ctx context.Context, chord, tuningID string) ([]model.Voicing, error) {
	var clauses []string
	var args []any
	if chord != "" {
		clauses = append(clauses, "chord = ?")
		args = append(args, chord)
	}
	if tuningID != "" {
		clauses = append(clauses, "tuning_id = ?")
		args = append(args, tuningID)
	}
	q := `SELECT payload_json FROM voicings`
	if len(clauses) > 0 {
		q += " WHERE " + strings.Join(clauses, " AND ")
	}
	q += " ORDER BY created_at DESC"

	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []model.Voicing{}
	for rows.Next() {
		var payload string
		if err := rows.Scan(&payload); err != nil {
			return nil, err
		}
		var v model.Voicing
		if err := json.Unmarshal([]byte(payload), &v); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// ListAnnotations returns all annotations for a song.
func (s *Store) ListAnnotations(ctx context.Context, songID string) ([]model.Annotation, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT payload_json FROM annotations WHERE song_id = ? ORDER BY created_at ASC
	`, songID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []model.Annotation{}
	for rows.Next() {
		var payload string
		if err := rows.Scan(&payload); err != nil {
			return nil, err
		}
		var a model.Annotation
		if err := json.Unmarshal([]byte(payload), &a); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// CreateAnnotation stores a new annotation for a song.
func (s *Store) CreateAnnotation(ctx context.Context, a *model.Annotation) (*model.Annotation, error) {
	if a.ID == "" {
		a.ID = uuid.NewString()
	}
	if a.Layer == "" {
		a.Layer = "personal"
	}
	if a.CreatedAt == "" {
		a.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	}
	payload, err := json.Marshal(a)
	if err != nil {
		return nil, err
	}
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO annotations (id, song_id, layer, payload_json, created_at)
		VALUES (?, ?, ?, ?, ?)
	`, a.ID, a.SongID, a.Layer, string(payload), a.CreatedAt)
	if err != nil {
		return nil, err
	}
	return a, nil
}

// DeleteAnnotation deletes a specific annotation for a song.
func (s *Store) DeleteAnnotation(ctx context.Context, songID, annID string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM annotations WHERE id = ? AND song_id = ?`, annID, songID)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// ListPatches returns all measure patches for a song.
func (s *Store) ListPatches(ctx context.Context, songID string) ([]model.MeasurePatch, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT payload_json FROM measure_patches WHERE song_id = ? ORDER BY created_at DESC
	`, songID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []model.MeasurePatch{}
	for rows.Next() {
		var payload string
		if err := rows.Scan(&payload); err != nil {
			return nil, err
		}
		var p model.MeasurePatch
		if err := json.Unmarshal([]byte(payload), &p); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// CreatePatch stores a new measure patch for a song.
func (s *Store) CreatePatch(ctx context.Context, p *model.MeasurePatch) (*model.MeasurePatch, error) {
	if p.ID == "" {
		p.ID = uuid.NewString()
	}
	if p.Status == "" {
		p.Status = "pending"
	}
	if p.CreatedAt == "" {
		p.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	}
	payload, err := json.Marshal(p)
	if err != nil {
		return nil, err
	}
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO measure_patches (id, song_id, status, payload_json, created_at)
		VALUES (?, ?, ?, ?, ?)
	`, p.ID, p.SongID, p.Status, string(payload), p.CreatedAt)
	if err != nil {
		return nil, err
	}
	return p, nil
}

// GetPatch retrieves a single measure patch by song ID and patch ID.
func (s *Store) GetPatch(ctx context.Context, songID, patchID string) (*model.MeasurePatch, error) {
	var payload string
	err := s.db.QueryRowContext(ctx, `
		SELECT payload_json FROM measure_patches WHERE id = ? AND song_id = ?
	`, patchID, songID).Scan(&payload)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	var p model.MeasurePatch
	if err := json.Unmarshal([]byte(payload), &p); err != nil {
		return nil, fmt.Errorf("unmarshal patch: %w", err)
	}
	return &p, nil
}

// UpdatePatchStatus updates the status ("applied" or "declined") of a measure patch.
func (s *Store) UpdatePatchStatus(ctx context.Context, songID, patchID, status string) (*model.MeasurePatch, error) {
	p, err := s.GetPatch(ctx, songID, patchID)
	if err != nil {
		return nil, err
	}
	p.Status = status
	payload, err := json.Marshal(p)
	if err != nil {
		return nil, err
	}
	res, err := s.db.ExecContext(ctx, `
		UPDATE measure_patches SET status = ?, payload_json = ? WHERE id = ? AND song_id = ?
	`, p.Status, string(payload), patchID, songID)
	if err != nil {
		return nil, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return nil, err
	}
	if n == 0 {
		return nil, ErrNotFound
	}
	return p, nil
}

// RecordShare notes a link this vault created, so its owner can list and revoke it.
// The shared content itself lives in the share store.
func (s *Store) RecordShare(ctx context.Context, sh *model.ShareSnapshot) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO shares (id, song_id, mode, created_at) VALUES (?, ?, ?, ?)
	`, sh.ID, sh.SongID, sh.Mode, sh.CreatedAt)
	return err
}

func (s *Store) ListShares(ctx context.Context, songID string) ([]model.ShareSnapshot, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, song_id, mode, created_at FROM shares WHERE song_id = ? ORDER BY created_at DESC
	`, songID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.ShareSnapshot{}
	for rows.Next() {
		var sh model.ShareSnapshot
		if err := rows.Scan(&sh.ID, &sh.SongID, &sh.Mode, &sh.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, sh)
	}
	return out, rows.Err()
}

func (s *Store) ForgetShare(ctx context.Context, id string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM shares WHERE id = ?`, id)
	return err
}

func hasWords(song *model.SongAST) bool {
	for _, section := range song.Sections {
		for _, m := range section.Measures {
			for _, b := range m.Beats {
				if strings.TrimSpace(b.Lyric) != "" {
					return true
				}
			}
		}
	}
	return false
}

func (s *Store) SaveSingalong(ctx context.Context, rec *model.SingalongRecord) error {
	ids, err := json.Marshal(rec.SongIDs)
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO singalongs (code, title, song_ids_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(code) DO UPDATE SET title = excluded.title, song_ids_json = excluded.song_ids_json, updated_at = excluded.updated_at
	`, rec.Code, rec.Title, string(ids), rec.CreatedAt, rec.UpdatedAt)
	return err
}

func (s *Store) ListSingalongs(ctx context.Context) ([]model.SingalongRecord, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT code, title, song_ids_json, created_at, updated_at FROM singalongs ORDER BY updated_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.SingalongRecord{}
	for rows.Next() {
		var rec model.SingalongRecord
		var ids string
		if err := rows.Scan(&rec.Code, &rec.Title, &ids, &rec.CreatedAt, &rec.UpdatedAt); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(ids), &rec.SongIDs); err != nil {
			return nil, fmt.Errorf("decode singalong %s: %w", rec.Code, err)
		}
		out = append(out, rec)
	}
	return out, rows.Err()
}

func (s *Store) DeleteSingalong(ctx context.Context, code string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM singalongs WHERE code = ?`, code)
	return err
}

// SaveSongbook inserts or updates a Songbook record.
func (s *Store) SaveSongbook(ctx context.Context, sb *model.Songbook) (*model.Songbook, error) {
	if sb.ID == "" {
		sb.ID = uuid.NewString()
	}
	if sb.CreatedAt == "" {
		sb.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	}
	if sb.TOC == nil {
		sb.TOC = []model.SongbookTOCEntry{}
	}
	payload, err := json.Marshal(sb)
	if err != nil {
		return nil, fmt.Errorf("marshal songbook: %w", err)
	}
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO songbooks (id, filename, title, page_count, payload_json, created_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			filename = excluded.filename,
			title = excluded.title,
			page_count = excluded.page_count,
			payload_json = excluded.payload_json
	`, sb.ID, sb.Filename, sb.Title, sb.PageCount, string(payload), sb.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("upsert songbook: %w", err)
	}
	return sb, nil
}

// ListSongbooks returns all uploaded songbooks ordered newest-first.
func (s *Store) ListSongbooks(ctx context.Context) ([]model.Songbook, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT payload_json FROM songbooks ORDER BY created_at DESC, title ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []model.Songbook{}
	for rows.Next() {
		var payload string
		if err := rows.Scan(&payload); err != nil {
			return nil, err
		}
		var sb model.Songbook
		if err := json.Unmarshal([]byte(payload), &sb); err != nil {
			return nil, err
		}
		if sb.TOC == nil {
			sb.TOC = []model.SongbookTOCEntry{}
		}
		out = append(out, sb)
	}
	return out, rows.Err()
}

// GetSongbook retrieves a single songbook by ID.
func (s *Store) GetSongbook(ctx context.Context, id string) (*model.Songbook, error) {
	var payload string
	err := s.db.QueryRowContext(ctx, `SELECT payload_json FROM songbooks WHERE id = ?`, id).Scan(&payload)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	var sb model.Songbook
	if err := json.Unmarshal([]byte(payload), &sb); err != nil {
		return nil, fmt.Errorf("unmarshal songbook: %w", err)
	}
	if sb.TOC == nil {
		sb.TOC = []model.SongbookTOCEntry{}
	}
	return &sb, nil
}

// SavePdfStrip inserts or updates a PdfStrip record.
func (s *Store) SavePdfStrip(ctx context.Context, st *model.PdfStrip) (*model.PdfStrip, error) {
	if st.ID == "" {
		st.ID = uuid.NewString()
	}
	if st.CreatedAt == "" {
		st.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	}
	if st.Mismatches == nil {
		st.Mismatches = []model.OmrMismatch{}
	}
	if st.Status == "" {
		st.Status = "verified"
	}
	payload, err := json.Marshal(st)
	if err != nil {
		return nil, fmt.Errorf("marshal pdf strip: %w", err)
	}
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO pdf_strips (id, song_id, measure_start, measure_end, page_num, image_url, confidence, status, payload_json, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			measure_start = excluded.measure_start,
			measure_end = excluded.measure_end,
			page_num = excluded.page_num,
			image_url = excluded.image_url,
			confidence = excluded.confidence,
			status = excluded.status,
			payload_json = excluded.payload_json
	`, st.ID, st.SongID, st.MeasureStart, st.MeasureEnd, st.PageNum, st.ImageURL, st.Confidence, st.Status, string(payload), st.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("upsert pdf strip: %w", err)
	}
	return st, nil
}

// ListPdfStrips returns all PdfStrips for a song ordered by measure_start ascending.
func (s *Store) ListPdfStrips(ctx context.Context, songID string) ([]model.PdfStrip, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT payload_json FROM pdf_strips WHERE song_id = ? ORDER BY measure_start ASC, page_num ASC, created_at ASC
	`, songID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []model.PdfStrip{}
	for rows.Next() {
		var payload string
		if err := rows.Scan(&payload); err != nil {
			return nil, err
		}
		var st model.PdfStrip
		if err := json.Unmarshal([]byte(payload), &st); err != nil {
			return nil, err
		}
		if st.Mismatches == nil {
			st.Mismatches = []model.OmrMismatch{}
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

// ClearPdfStrips deletes all PdfStrips associated with songID.
func (s *Store) ClearPdfStrips(ctx context.Context, songID string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM pdf_strips WHERE song_id = ?`, songID)
	return err
}

// ListMeasureMastery returns all SM-2 mastery records for a song ordered by measure_index ascending.
func (s *Store) ListMeasureMastery(ctx context.Context, songID string) ([]model.MeasureMastery, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT song_id, measure_index, ease_factor, interval_days, repetitions, accuracy_ema, max_clean_bpm, last_practiced_at, next_review_at
		FROM measure_mastery
		WHERE song_id = ?
		ORDER BY measure_index ASC
	`, songID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []model.MeasureMastery{}
	for rows.Next() {
		var m model.MeasureMastery
		if err := rows.Scan(
			&m.SongID, &m.MeasureIndex, &m.EaseFactor, &m.IntervalDays,
			&m.Repetitions, &m.AccuracyEMA, &m.MaxCleanBPM, &m.LastPracticedAt, &m.NextReviewAt,
		); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// ListAllMeasureMastery returns all SM-2 mastery records across all songs.
func (s *Store) ListAllMeasureMastery(ctx context.Context) ([]model.MeasureMastery, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT song_id, measure_index, ease_factor, interval_days, repetitions, accuracy_ema, max_clean_bpm, last_practiced_at, next_review_at
		FROM measure_mastery
		ORDER BY song_id ASC, measure_index ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []model.MeasureMastery{}
	for rows.Next() {
		var m model.MeasureMastery
		if err := rows.Scan(
			&m.SongID, &m.MeasureIndex, &m.EaseFactor, &m.IntervalDays,
			&m.Repetitions, &m.AccuracyEMA, &m.MaxCleanBPM, &m.LastPracticedAt, &m.NextReviewAt,
		); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// UpsertMeasureMastery inserts or updates a per-measure SM-2 mastery record.
func (s *Store) UpsertMeasureMastery(ctx context.Context, m *model.MeasureMastery) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO measure_mastery (
			song_id, measure_index, ease_factor, interval_days, repetitions,
			accuracy_ema, max_clean_bpm, last_practiced_at, next_review_at
		)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(song_id, measure_index) DO UPDATE SET
			ease_factor = excluded.ease_factor,
			interval_days = excluded.interval_days,
			repetitions = excluded.repetitions,
			accuracy_ema = excluded.accuracy_ema,
			max_clean_bpm = excluded.max_clean_bpm,
			last_practiced_at = excluded.last_practiced_at,
			next_review_at = excluded.next_review_at
	`, m.SongID, m.MeasureIndex, m.EaseFactor, m.IntervalDays, m.Repetitions,
		m.AccuracyEMA, m.MaxCleanBPM, m.LastPracticedAt, m.NextReviewAt)
	if err != nil {
		return fmt.Errorf("upsert measure mastery: %w", err)
	}
	return nil
}

// SavePracticeSession inserts a new practice session log and returns it.
func (s *Store) SavePracticeSession(ctx context.Context, sess *model.PracticeSession) (*model.PracticeSession, error) {
	if sess.ID == "" {
		sess.ID = uuid.NewString()
	}
	if sess.CreatedAt == "" {
		sess.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	}
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO practice_sessions (
			id, song_id, mode, bar_start, bar_end, tempo_pct,
			accuracy, timing_drift_ms, switches_per_min, created_at
		)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, sess.ID, sess.SongID, sess.Mode, sess.BarStart, sess.BarEnd, sess.TempoPct,
		sess.Accuracy, sess.TimingDriftMs, sess.SwitchesPerMin, sess.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("insert practice session: %w", err)
	}
	return sess, nil
}

// ListPracticeSessions returns recent practice sessions for a song ordered newest-first.
func (s *Store) ListPracticeSessions(ctx context.Context, songID string, limit int) ([]model.PracticeSession, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, song_id, mode, bar_start, bar_end, tempo_pct, accuracy, timing_drift_ms, switches_per_min, created_at
		FROM practice_sessions
		WHERE song_id = ?
		ORDER BY created_at DESC, rowid DESC
		LIMIT ?
	`, songID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []model.PracticeSession{}
	for rows.Next() {
		var sess model.PracticeSession
		if err := rows.Scan(
			&sess.ID, &sess.SongID, &sess.Mode, &sess.BarStart, &sess.BarEnd,
			&sess.TempoPct, &sess.Accuracy, &sess.TimingDriftMs, &sess.SwitchesPerMin, &sess.CreatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, sess)
	}
	return out, rows.Err()
}

// GetSetting retrieves a setting value by key from app_settings.
// Returns "", nil if the key is not present.
func (s *Store) GetSetting(ctx context.Context, key string) (string, error) {
	var val string
	err := s.db.QueryRowContext(ctx, `SELECT value FROM app_settings WHERE key = ?`, key).Scan(&val)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return val, nil
}

// SetSetting inserts or updates a key-value setting in app_settings.
func (s *Store) SetSetting(ctx context.Context, key, value string) error {
	now := time.Now().UTC().Format(time.RFC3339)
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO app_settings (key, value, updated_at)
		VALUES (?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET
			value = excluded.value,
			updated_at = excluded.updated_at
	`, key, value, now)
	if err != nil {
		return fmt.Errorf("upsert app_setting %q: %w", key, err)
	}
	return nil
}

// TranscribedLine returns a line of music that an unfinished transcription already read.
func (s *Store) TranscribedLine(ctx context.Context, songID, key string) (string, error) {
	var payload string
	err := s.db.QueryRowContext(ctx, `SELECT payload_json FROM transcribed_lines WHERE song_id = ? AND key = ?`, songID, key).Scan(&payload)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	return payload, err
}

func (s *Store) SaveTranscribedLine(ctx context.Context, songID, key, payload string) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO transcribed_lines (song_id, key, payload_json) VALUES (?, ?, ?)
		ON CONFLICT(song_id, key) DO UPDATE SET payload_json = excluded.payload_json
	`, songID, key, payload)
	return err
}

func (s *Store) ClearTranscribedLines(ctx context.Context, songID string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM transcribed_lines WHERE song_id = ?`, songID)
	return err
}

// SaveTranscriptionRun records a completed or failed transcription run for debugging & cost tracking.
func (s *Store) SaveTranscriptionRun(ctx context.Context, run *model.TranscriptionRun) (*model.TranscriptionRun, error) {
	if run.ID == "" {
		run.ID = uuid.NewString()
	}
	if run.CreatedAt == "" {
		run.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	}
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO transcription_runs (
			id, song_id, model, status, pages_processed, measure_count,
			input_tokens, output_tokens, total_tokens, estimated_cost_usd,
			duration_ms, error_message, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, run.ID, run.SongID, run.Model, run.Status, run.PagesProcessed, run.MeasureCount,
		run.InputTokens, run.OutputTokens, run.TotalTokens, run.EstimatedCostUSD,
		run.DurationMs, run.ErrorMessage, run.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("insert transcription_run: %w", err)
	}
	return run, nil
}

// Runs before this used longer answers and cut pages differently, so they cost far more.
const cheaperRunsSince = "2026-12-24T18:00:00Z"

// TranscriptionSpend adds up what songs and songbook contents have cost, failed runs included.
func (s *Store) TranscriptionSpend(ctx context.Context) (songs, contents float64, err error) {
	err = s.db.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(CASE WHEN status != 'contents' THEN estimated_cost_usd END), 0),
		       COALESCE(SUM(CASE WHEN status = 'contents' THEN estimated_cost_usd END), 0)
		FROM transcription_runs
	`).Scan(&songs, &contents)
	return songs, contents, err
}

// ModelUsage adds up the completed runs of one model.
func (s *Store) ModelUsage(ctx context.Context, modelName string) (pages, inputTokens, outputTokens int, err error) {
	err = s.db.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(pages_processed), 0), COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0)
		FROM transcription_runs
		WHERE model = ? AND status = 'completed' AND pages_processed > 0 AND output_tokens > 0 AND created_at >= ?
	`, modelName, cheaperRunsSince).Scan(&pages, &inputTokens, &outputTokens)
	return pages, inputTokens, outputTokens, err
}

// ListTranscriptionRuns returns transcription history for a song, newest first.
func (s *Store) ListTranscriptionRuns(ctx context.Context, songID string) ([]model.TranscriptionRun, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, song_id, model, status, pages_processed, measure_count,
		       input_tokens, output_tokens, total_tokens, estimated_cost_usd,
		       duration_ms, error_message, created_at
		FROM transcription_runs
		WHERE song_id = ?
		ORDER BY created_at DESC
		LIMIT 30
	`, songID)
	if err != nil {
		return nil, fmt.Errorf("list transcription_runs: %w", err)
	}
	defer rows.Close()

	out := make([]model.TranscriptionRun, 0)
	for rows.Next() {
		var r model.TranscriptionRun
		if err := rows.Scan(
			&r.ID, &r.SongID, &r.Model, &r.Status, &r.PagesProcessed, &r.MeasureCount,
			&r.InputTokens, &r.OutputTokens, &r.TotalTokens, &r.EstimatedCostUSD,
			&r.DurationMs, &r.ErrorMessage, &r.CreatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// GetUserLibraryPrefs retrieves a user's favorites and custom folders from SQLite.
// Returns an empty UserLibraryPrefs struct with initialized slices if not found.
func (s *Store) GetUserLibraryPrefs(ctx context.Context, userID string) (*model.UserLibraryPrefs, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		userID = "local"
	}
	var payload string
	err := s.db.QueryRowContext(ctx, `SELECT payload_json FROM user_library_prefs WHERE user_id = ?`, userID).Scan(&payload)
	if errors.Is(err, sql.ErrNoRows) {
		return &model.UserLibraryPrefs{
			FavoriteSongIDs: []string{},
			Folders:         []model.SongFolder{},
		}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get user_library_prefs: %w", err)
	}
	var prefs model.UserLibraryPrefs
	if err := json.Unmarshal([]byte(payload), &prefs); err != nil {
		return nil, fmt.Errorf("unmarshal user_library_prefs: %w", err)
	}
	if prefs.FavoriteSongIDs == nil {
		prefs.FavoriteSongIDs = []string{}
	}
	if prefs.Folders == nil {
		prefs.Folders = []model.SongFolder{}
	}
	for i := range prefs.Folders {
		if prefs.Folders[i].SongIDs == nil {
			prefs.Folders[i].SongIDs = []string{}
		}
	}
	return &prefs, nil
}

// SaveUserLibraryPrefs persists a user's favorites and custom folders to SQLite.
func (s *Store) SaveUserLibraryPrefs(ctx context.Context, userID string, prefs *model.UserLibraryPrefs) (*model.UserLibraryPrefs, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		userID = "local"
	}
	if prefs == nil {
		prefs = &model.UserLibraryPrefs{}
	}
	now := time.Now().UTC().Format(time.RFC3339)
	if prefs.FavoriteSongIDs == nil {
		prefs.FavoriteSongIDs = []string{}
	}
	if prefs.Folders == nil {
		prefs.Folders = []model.SongFolder{}
	}
	for i := range prefs.Folders {
		if strings.TrimSpace(prefs.Folders[i].ID) == "" {
			prefs.Folders[i].ID = uuid.NewString()
		}
		if strings.TrimSpace(prefs.Folders[i].CreatedAt) == "" {
			prefs.Folders[i].CreatedAt = now
		}
		if prefs.Folders[i].SongIDs == nil {
			prefs.Folders[i].SongIDs = []string{}
		}
	}
	prefs.UpdatedAt = now

	payload, err := json.Marshal(prefs)
	if err != nil {
		return nil, fmt.Errorf("marshal user_library_prefs: %w", err)
	}
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO user_library_prefs (user_id, payload_json, updated_at)
		VALUES (?, ?, ?)
		ON CONFLICT(user_id) DO UPDATE SET
			payload_json = excluded.payload_json,
			updated_at = excluded.updated_at
	`, userID, string(payload), now)
	if err != nil {
		return nil, fmt.Errorf("upsert user_library_prefs: %w", err)
	}
	return prefs, nil
}
