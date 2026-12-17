package api

import (
	"embed"
	"io/fs"
)

//go:embed all:webdist
var embeddedWebDist embed.FS

func StaticFS() (fs.FS, error) {
	return fs.Sub(embeddedWebDist, "webdist")
}
