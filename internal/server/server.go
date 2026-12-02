package server

import (
	"crypto/sha256"
	"crypto/subtle"
	"embed"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"immich-filter-playground/internal/config"
	"immich-filter-playground/internal/immich"
)

//go:embed static/*
var embeddedStatic embed.FS

// Server serves the Immich Filter Playground web UI and API endpoints.
type Server struct {
	cfg      *config.Config
	client   *immich.Client
	profiles *profileStore
	mux      *http.ServeMux
	version  string
}

// New creates and configures a new Server instance.
func New(cfg *config.Config, version string) *Server {
	s := &Server{
		cfg: cfg,
		client: immich.NewClientWithOptions(cfg.Immich.URL, immich.ClientOptions{
			InsecureSkipVerify: cfg.Immich.InsecureSkipVerify,
			Timeout:            time.Duration(cfg.Immich.TimeoutSeconds) * time.Second,
		}),
		profiles: newProfileStore(cfg.Server.ProfilesFile),
		mux:      http.NewServeMux(),
		version:  version,
	}
	s.routes()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if s.cfg.Server.AuthPassword != "" && r.URL.Path != "/healthz" {
		user, pass, ok := r.BasicAuth()
		expectedUser := sha256.Sum256([]byte(s.cfg.Server.AuthUsername))
		gotUser := sha256.Sum256([]byte(user))
		expectedPass := sha256.Sum256([]byte(s.cfg.Server.AuthPassword))
		gotPass := sha256.Sum256([]byte(pass))
		userMatch := subtle.ConstantTimeCompare(gotUser[:], expectedUser[:]) == 1
		passMatch := subtle.ConstantTimeCompare(gotPass[:], expectedPass[:]) == 1
		if !ok || !userMatch || !passMatch {
			w.Header().Set("WWW-Authenticate", `Basic realm="Immich Filter Playground", charset="UTF-8"`)
			http.Error(w, "Unauthorized", http.StatusUnauthorized)
			return
		}
	}
	s.mux.ServeHTTP(w, r)
}

func (s *Server) routes() {
	s.mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"status":     "ok",
			"configured": s.cfg.IsConfigured(),
			"version":    s.version,
		})
	})
	s.mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok\n"))
	})

	s.mux.HandleFunc("GET /api/bootstrap", s.handleBootstrap)
	s.mux.HandleFunc("GET /api/metadata", s.handleGetMetadata)
	s.mux.HandleFunc("POST /api/metadata/refresh", s.handleRefreshMetadata)
	s.mux.HandleFunc("POST /api/search", s.handleSearch)
	s.mux.HandleFunc("POST /api/search/count", s.handleSearchCount)
	s.mux.HandleFunc("GET /api/media/{kind}/{id}", s.handleMediaProxy)

	// Search Profiles
	s.mux.HandleFunc("GET /api/profiles", s.handleGetProfiles)
	s.mux.HandleFunc("POST /api/profiles", s.handleSaveProfile)
	s.mux.HandleFunc("POST /api/profiles/import", s.handleImportProfiles)
	s.mux.HandleFunc("PATCH /api/profiles/{id}", s.handleRenameProfile)
	s.mux.HandleFunc("DELETE /api/profiles/{id}", s.handleDeleteProfile)

	// Serve static frontend files (prefer local disk in dev if present, otherwise embedded FS)
	staticSub, err := fs.Sub(embeddedStatic, "static")
	if err != nil {
		panic(err)
	}
	embeddedFileServer := http.FileServer(http.FS(staticSub))

	s.mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		localDir := filepath.Join("internal", "server", "static")
		if r.URL.Path == "/" || r.URL.Path == "/index.html" {
			var index []byte
			var err error
			if info, statErr := os.Stat(localDir); statErr == nil && info.IsDir() {
				index, err = os.ReadFile(filepath.Join(localDir, "index.html"))
			} else {
				index, err = fs.ReadFile(staticSub, "index.html")
			}
			if err != nil {
				http.Error(w, "Failed to read application page: "+err.Error(), http.StatusInternalServerError)
				return
			}

			displayVersion := ""
			if v := strings.TrimSpace(s.version); v != "" {
				displayVersion = "v" + strings.TrimPrefix(v, "v")
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte(strings.ReplaceAll(string(index), "{{APP_VERSION}}", displayVersion)))
			return
		}
		if info, err := os.Stat(localDir); err == nil && info.IsDir() {
			http.FileServer(http.Dir(localDir)).ServeHTTP(w, r)
			return
		}
		embeddedFileServer.ServeHTTP(w, r)
	})
}
