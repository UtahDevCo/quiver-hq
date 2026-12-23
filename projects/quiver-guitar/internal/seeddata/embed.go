package seeddata

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

// This repository and every visitor can read these files. Each song must carry a
// `rights` block naming a public domain or CC0 source.
//
//go:embed songs/*.json
var files embed.FS

type Seed struct {
	Song model.SongAST
	Hash string
}

func Songs() ([]Seed, error) {
	entries, err := files.ReadDir("songs")
	if err != nil {
		return nil, err
	}
	seeds := make([]Seed, 0, len(entries))
	for _, entry := range entries {
		raw, err := files.ReadFile("songs/" + entry.Name())
		if err != nil {
			return nil, err
		}
		var song model.SongAST
		if err := json.Unmarshal(raw, &song); err != nil {
			return nil, fmt.Errorf("%s: %w", entry.Name(), err)
		}
		if song.Rights == nil || song.Rights.License == "" || song.Rights.SourceURL == "" {
			return nil, fmt.Errorf("%s: library songs must state their license and source", entry.Name())
		}
		sum := sha256.Sum256(raw)
		seeds = append(seeds, Seed{Song: song, Hash: hex.EncodeToString(sum[:])})
	}
	return seeds, nil
}
