package webembed

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var embeddedFS embed.FS

// DistFS returns the embedded SPA dist directory rooted at dist/.
func DistFS() (fs.FS, error) {
	return fs.Sub(embeddedFS, "dist")
}
