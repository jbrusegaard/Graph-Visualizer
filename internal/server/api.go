package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/jbrusegaard/Graph-Visualizer/internal/gremlin"
)

// Backend is the browse/query surface the API needs from a connection.
type Backend interface {
	Schema(context.Context) (gremlin.Schema, error)
	Elements(context.Context, gremlin.ElementsRequest) (gremlin.ElementsResult, error)
	Element(context.Context, gremlin.ElementRequest) (gremlin.ElementDetail, error)
	UpdateProperty(context.Context, gremlin.PropertyUpdateRequest) (gremlin.ElementDetail, error)
	Neighbors(context.Context, gremlin.NeighborsRequest) (gremlin.Subgraph, error)
	Subgraph(context.Context, []gremlin.ID) (gremlin.Subgraph, error)
	Query(context.Context, gremlin.QueryRequest) (gremlin.QueryResult, error)
	Close() error
}

// Dialer opens a connection to a Gremlin server.
type Dialer func(ctx context.Context, cfg gremlin.Config) (Backend, error)

// WithDialer overrides how connections are opened (used by tests).
func WithDialer(d Dialer) Option {
	return func(s *Server) { s.dial = d }
}

var _ Backend = (*gremlin.Conn)(nil)

type connEntry struct {
	cfg     gremlin.Config
	backend Backend
}

var traversalSourceRe = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

func (s *Server) registerAPI(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/connections", s.handleConnect)
	mux.HandleFunc("POST /api/connections/{id}/close", s.handleClose)
	mux.HandleFunc("GET /api/connections/{id}/schema", s.handleSchema)
	mux.HandleFunc("POST /api/connections/{id}/elements", s.handleElements)
	mux.HandleFunc("POST /api/connections/{id}/element", s.handleElement)
	mux.HandleFunc("POST /api/connections/{id}/element/property", s.handleUpdateProperty)
	mux.HandleFunc("POST /api/connections/{id}/neighbors", s.handleNeighbors)
	mux.HandleFunc("POST /api/connections/{id}/subgraph", s.handleSubgraph)
	mux.HandleFunc("POST /api/connections/{id}/query", s.handleQuery)
}

// loopbackGuard rejects requests whose Host is not loopback and any Origin
// that does not match the Host (DNS-rebinding and cross-site request guard).
func loopbackGuard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isLoopbackHost(r.Host) {
			writeError(w, http.StatusForbidden, "forbidden host")
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" {
			u, err := url.Parse(origin)
			if err != nil || u.Host != r.Host {
				writeError(w, http.StatusForbidden, "forbidden origin")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func isLoopbackHost(hostport string) bool {
	host := hostport
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		host = h
	}
	switch host {
	case "127.0.0.1", "localhost", "::1", "[::1]":
		return true
	}
	return false
}

type connectionRequest struct {
	URL                string `json:"url"`
	Username           string `json:"username,omitempty"`
	Password           string `json:"password,omitempty"`
	TraversalSource    string `json:"traversalSource,omitempty"`
	InsecureSkipVerify bool   `json:"insecureSkipVerify,omitempty"`
}

func (s *Server) handleConnect(w http.ResponseWriter, r *http.Request) {
	var req connectionRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	u, err := url.Parse(req.URL)
	if err != nil || (u.Scheme != "ws" && u.Scheme != "wss") || u.Host == "" {
		writeError(w, http.StatusBadRequest, "url must be a ws:// or wss:// endpoint")
		return
	}
	if u.User != nil {
		writeError(w, http.StatusBadRequest, "url must not include credentials; use the username and password fields")
		return
	}
	source := req.TraversalSource
	if source == "" {
		source = "g"
	}
	if !traversalSourceRe.MatchString(source) {
		writeError(w, http.StatusBadRequest, "invalid traversalSource")
		return
	}
	cfg := gremlin.Config{
		URL:                req.URL,
		TraversalSource:    source,
		Username:           req.Username,
		Password:           req.Password,
		InsecureSkipVerify: req.InsecureSkipVerify,
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	backend, err := s.dial(ctx, cfg)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	id, err := randomID()
	if err != nil {
		_ = backend.Close()
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.mu.Lock()
	s.conns[id] = &connEntry{cfg: cfg, backend: backend}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]string{"id": id})
}

func (s *Server) handleClose(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	s.mu.Lock()
	entry, ok := s.conns[id]
	if ok {
		delete(s.conns, id)
	}
	s.mu.Unlock()
	if !ok {
		writeError(w, http.StatusNotFound, "unknown connection")
		return
	}
	_ = entry.backend.Close()
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) lookup(w http.ResponseWriter, r *http.Request) (*connEntry, bool) {
	id := r.PathValue("id")
	s.mu.Lock()
	entry, ok := s.conns[id]
	s.mu.Unlock()
	if !ok {
		writeError(w, http.StatusNotFound, "unknown connection")
		return nil, false
	}
	return entry, true
}

func (s *Server) handleSchema(w http.ResponseWriter, r *http.Request) {
	entry, ok := s.lookup(w, r)
	if !ok {
		return
	}
	schema, err := entry.backend.Schema(r.Context())
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, schema)
}

func (s *Server) handleElements(w http.ResponseWriter, r *http.Request) {
	entry, ok := s.lookup(w, r)
	if !ok {
		return
	}
	var req gremlin.ElementsRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Kind != "vertex" && req.Kind != "edge" {
		writeError(w, http.StatusBadRequest, "kind must be vertex or edge")
		return
	}
	if req.Label == "" {
		writeError(w, http.StatusBadRequest, "label is required")
		return
	}
	if req.Offset < 0 {
		writeError(w, http.StatusBadRequest, "offset must be non-negative")
		return
	}
	if req.Limit < 1 || req.Limit > 500 {
		writeError(w, http.StatusBadRequest, "limit must be between 1 and 500")
		return
	}
	res, err := entry.backend.Elements(r.Context(), req)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleElement(w http.ResponseWriter, r *http.Request) {
	entry, ok := s.lookup(w, r)
	if !ok {
		return
	}
	var req gremlin.ElementRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Kind != "vertex" && req.Kind != "edge" {
		writeError(w, http.StatusBadRequest, "kind must be vertex or edge")
		return
	}
	res, err := entry.backend.Element(r.Context(), req)
	if errors.Is(err, gremlin.ErrNotFound) {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleUpdateProperty(w http.ResponseWriter, r *http.Request) {
	entry, ok := s.lookup(w, r)
	if !ok {
		return
	}
	var req gremlin.PropertyUpdateRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := entry.backend.UpdateProperty(r.Context(), req)
	if errors.Is(err, gremlin.ErrInvalidPropertyUpdate) {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if errors.Is(err, gremlin.ErrNotFound) {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleNeighbors(w http.ResponseWriter, r *http.Request) {
	entry, ok := s.lookup(w, r)
	if !ok {
		return
	}
	var req gremlin.NeighborsRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	switch req.Direction {
	case "out", "in", "both":
	default:
		writeError(w, http.StatusBadRequest, "direction must be out, in or both")
		return
	}
	res, err := entry.backend.Neighbors(r.Context(), req)
	if errors.Is(err, gremlin.ErrNotFound) {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleSubgraph(w http.ResponseWriter, r *http.Request) {
	entry, ok := s.lookup(w, r)
	if !ok {
		return
	}
	var req struct {
		IDs []gremlin.ID `json:"ids"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if len(req.IDs) < 1 || len(req.IDs) > 500 {
		writeError(w, http.StatusBadRequest, "ids must contain between 1 and 500 items")
		return
	}
	res, err := entry.backend.Subgraph(r.Context(), req.IDs)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleQuery(w http.ResponseWriter, r *http.Request) {
	entry, ok := s.lookup(w, r)
	if !ok {
		return
	}
	var req gremlin.QueryRequest
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(req.Script) == "" {
		writeError(w, http.StatusBadRequest, "script is required")
		return
	}
	// Plain JSON decoding turns every number into float64, which reaches the
	// server as a Double and never matches Long/Integer IDs or values. Keep
	// integral numbers as int64 and fractional ones as float64.
	req.Bindings = normalizeBindings(req.Bindings)
	if req.TimeoutMs <= 0 {
		req.TimeoutMs = 30000
	}
	if req.TimeoutMs > 300000 {
		req.TimeoutMs = 300000
	}
	if req.MaxResults <= 0 {
		req.MaxResults = 1000
	}
	if req.MaxResults > 10000 {
		req.MaxResults = 10000
	}
	queryBackend, err := s.dial(r.Context(), entry.cfg)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	defer queryBackend.Close()
	res, err := queryBackend.Query(r.Context(), req)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
	dec.UseNumber()
	if err := dec.Decode(dst); err != nil {
		return fmt.Errorf("invalid JSON body: %w", err)
	}
	return nil
}

func normalizeBindings(in map[string]any) map[string]any {
	if len(in) == 0 {
		return in
	}
	out := make(map[string]any, len(in))
	for k, v := range in {
		out[k] = normalizeBindingValue(v)
	}
	return out
}

func normalizeBindingValue(v any) any {
	switch x := v.(type) {
	case json.Number:
		if n, err := x.Int64(); err == nil {
			return n
		}
		if f, err := x.Float64(); err == nil {
			return f
		}
		return x.String()
	case map[string]any:
		out := make(map[string]any, len(x))
		for k, vv := range x {
			out[k] = normalizeBindingValue(vv)
		}
		return out
	case []any:
		out := make([]any, len(x))
		for i, vv := range x {
			out[i] = normalizeBindingValue(vv)
		}
		return out
	default:
		return v
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func randomID() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
