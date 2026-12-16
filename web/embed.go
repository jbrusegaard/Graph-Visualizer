package web

import "embed"

// Dist holds the built frontend (web/dist). The directory only contains a
// placeholder until `make web` runs; the server falls back to a notice page
// when index.html is missing.
//
//go:embed all:dist
var Dist embed.FS
