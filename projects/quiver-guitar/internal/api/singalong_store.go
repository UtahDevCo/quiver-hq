package api

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"

	"github.com/quiver-hq/quiver-guitar/internal/db"
	"github.com/quiver-hq/quiver-guitar/internal/model"
)

// Codes get read aloud and typed on phones, so they leave out 0, 1, i, l and o.
const (
	codeAlphabet = "23456789abcdefghjkmnpqrstuvwxyz"
	codeLength   = 8
)

var singalongCode = regexp.MustCompile(`^[2-9a-hjkmnp-z]{8}$`)

// SingalongStore keeps singalongs outside any vault, like ShareStore.
type SingalongStore struct {
	Dir string
}

func newCode() string {
	code := make([]byte, 0, codeLength)
	for len(code) < codeLength {
		var b [1]byte
		_, _ = rand.Read(b[:])
		if n := int(b[0] & 31); n < len(codeAlphabet) {
			code = append(code, codeAlphabet[n])
		}
	}
	return string(code)
}

func (s *SingalongStore) path(code string) (string, error) {
	if !singalongCode.MatchString(code) {
		return "", db.ErrNotFound
	}
	return filepath.Join(s.Dir, code+".json"), nil
}

func (s *SingalongStore) Create(set *model.Singalong) error {
	if err := os.MkdirAll(s.Dir, 0o700); err != nil {
		return err
	}
	for range 5 {
		set.Code = newCode()
		path, err := s.path(set.Code)
		if err != nil {
			return err
		}
		if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
			return s.write(path, set)
		}
	}
	return errors.New("no free code found")
}

func (s *SingalongStore) write(path string, set *model.Singalong) error {
	raw, err := json.Marshal(set)
	if err != nil {
		return fmt.Errorf("marshal singalong: %w", err)
	}
	return os.WriteFile(path, raw, 0o600)
}

func (s *SingalongStore) Get(code string) (*model.Singalong, error) {
	path, err := s.path(code)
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
	var set model.Singalong
	if err := json.Unmarshal(raw, &set); err != nil {
		return nil, fmt.Errorf("decode singalong: %w", err)
	}
	return &set, nil
}

func (s *SingalongStore) owned(code, ownerUID string) (*model.Singalong, string, error) {
	set, err := s.Get(code)
	if err != nil {
		return nil, "", err
	}
	if set.OwnerUID != ownerUID {
		return nil, "", db.ErrNotFound
	}
	path, err := s.path(code)
	return set, path, err
}

// Replace swaps the songs and title behind a link its owner already shared.
func (s *SingalongStore) Replace(set *model.Singalong) error {
	old, path, err := s.owned(set.Code, set.OwnerUID)
	if err != nil {
		return err
	}
	set.CreatedAt = old.CreatedAt
	return s.write(path, set)
}

func (s *SingalongStore) Delete(code, ownerUID string) error {
	_, path, err := s.owned(code, ownerUID)
	if err != nil {
		return err
	}
	return os.Remove(path)
}
