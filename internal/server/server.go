package server

import (
	"bytes"
	"io/fs"
	"net/http"
	"path"
	"strings"
	"time"
)

// Option configures a Server.
type Option func(*Server)

// Server serves the embedded UI and the local JSON API.
type Server struct {
	ui   fs.FS
	opts []Option
}

// New builds a Server that serves the UI from ui.
func New(ui fs.FS, opts ...Option) *Server {
	s := &Server{ui: ui}
	for _, opt := range opts {
		opt(s)
	}
	return s
}

// Handler returns the HTTP handler for the UI and the API.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("/", s.handleUI)
	return mux
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write([]byte(`{"ok":true}`))
}

const fallbackHTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>gremlin-viewer</title></head>
<body>
<h1>gremlin-viewer</h1>
<p>The web UI has not been built yet. Run <code>make web</code> and restart the binary.</p>
</body>
</html>
`

func (s *Server) handleUI(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		http.NotFound(w, r)
		return
	}
	name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
	if name == "" {
		name = "index.html"
	}
	if data, err := fs.ReadFile(s.ui, name); err == nil {
		http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(data))
		return
	}
	if data, err := fs.ReadFile(s.ui, "index.html"); err == nil {
		http.ServeContent(w, r, "index.html", time.Time{}, bytes.NewReader(data))
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(fallbackHTML))
}
