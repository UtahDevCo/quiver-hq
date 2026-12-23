package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
)

var shareToken = regexp.MustCompile(`^[a-f0-9]{32}$`)

// ShareStore keeps share snapshots outside any vault, because the person opening a link
// is not the person who made it.
type ShareStore struct {
	Dir string
}

func (s *ShareStore) path(token string) (string, error) {
	if !shareToken.MatchString(token) {
		return "", db.ErrNotFound
	}
	return filepath.Join(s.Dir, token+".json"), nil
}

func (s *ShareStore) Create(_ context.Context, snapshot *model.ShareSnapshot) error {
	snapshot.ID = strings.ReplaceAll(uuid.NewString(), "-", "")
	snapshot.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	raw, err := json.Marshal(snapshot)
	if err != nil {
		return fmt.Errorf("marshal share: %w", err)
	}
	if err := os.MkdirAll(s.Dir, 0o700); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(s.Dir, snapshot.ID+".json"), raw, 0o600)
}

func (s *ShareStore) Get(_ context.Context, token string) (*model.ShareSnapshot, error) {
	path, err := s.path(token)
	if err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, db.ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	var snapshot model.ShareSnapshot
	if err := json.Unmarshal(raw, &snapshot); err != nil {
		return nil, fmt.Errorf("decode share: %w", err)
	}
	return &snapshot, nil
}

func (s *ShareStore) Delete(ctx context.Context, token, ownerUID string) error {
	snapshot, err := s.Get(ctx, token)
	if err != nil {
		return err
	}
	if snapshot.OwnerUID != ownerUID {
		return db.ErrNotFound
	}
	path, err := s.path(token)
	if err != nil {
		return err
	}
	return os.Remove(path)
}
