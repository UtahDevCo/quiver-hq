// Package testsong is a generated 137-bar song for tests. Go and web tests share the JSON.
package testsong

import (
	_ "embed"
	"encoding/json"

	"github.com/quiver-hq/quiver-guitar/internal/model"
)

const ID = "fixture-song"

//go:embed fixture.json
var raw []byte

func Song() *model.SongAST {
	var song model.SongAST
	if err := json.Unmarshal(raw, &song); err != nil {
		panic(err)
	}
	return &song
}
