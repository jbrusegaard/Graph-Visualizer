package server

import (
	"bytes"
	"context"
	"io/fs"
	"net/http"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/jbrusegaard/Graph-Visualizer/internal/gremlin"
)

// Option configures a Server.
type Option func(*Server)

// Server serves the embedded UI and the local JSON API.
type Server struct {
	ui    fs.FS
	dial  Dialer
	mu    sync.Mutex
	conns map[string]*connEntry
}

// New builds a Server that serves the UI from ui.
func New(ui fs.FS, opts ...Option) *Server {
	s := &Server{
		ui: ui,
		dial: func(ctx context.Context, cfg gremlin.Config) (Backend, error) {
			return gremlin.Dial(ctx, cfg)
		},
		conns: make(map[string]*connEntry),
	}
	for _, opt := range opts {
		opt(s)
	}
	return s
}

// Handler returns the HTTP handler for the UI and the API.
func (s *Server) Handler() http.Handler {
	root := http.NewServeMux()
	root.HandleFunc("GET /api/health", s.handleHealth)
	api := http.NewServeMux()
	s.registerAPI(api)
	root.Handle("/api/", loopbackGuard(api))
	root.HandleFunc("/", s.handleUI)
	return root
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
