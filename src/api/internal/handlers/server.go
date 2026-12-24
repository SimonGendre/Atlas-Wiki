package handlers

import (
	"database/sql"
	"encoding/json"
	"io/fs"
	"net/http"
	"path"
	"strings"

	"worldbuilding-app/api/internal/auth"
	"worldbuilding-app/api/internal/config"
	"worldbuilding-app/api/internal/logger"
)

type Server struct {
	DB       *sql.DB
	Cfg      config.Config
	Auth     *auth.Manager
	StaticFS fs.FS
	Log      *logger.Logger
}

func NewServer(db *sql.DB, cfg config.Config, staticFS fs.FS, log *logger.Logger) *Server {
	return &Server{
		DB:       db,
		Cfg:      cfg,
		Auth:     auth.NewManager(db, cfg, log),
		StaticFS: staticFS,
		Log:      log,
	}
}

func (s *Server) audit(action, msg string, kv ...any) {
	if s.Log != nil {
		s.Log.Info(action, msg, kv...)
	}
}

func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()

	// Auth endpoints (public)
	mux.HandleFunc("POST /api/v1/auth/login", s.Auth.HandleLogin)
	mux.HandleFunc("POST /api/v1/auth/logout", s.Auth.HandleLogout)
	mux.HandleFunc("GET /api/v1/auth/me", s.Auth.HandleMe)

	// Protected API routes
	api := http.NewServeMux()

	// Worlds & shared property keys
	api.HandleFunc("GET /api/v1/worlds", s.listWorlds)
	api.HandleFunc("POST /api/v1/worlds", s.createWorld)
	api.HandleFunc("POST /api/v1/worlds/import.zip", s.importWorldZip)
	api.HandleFunc("PATCH /api/v1/worlds/{id}", s.updateWorld)
	api.HandleFunc("DELETE /api/v1/worlds/{id}", s.deleteWorld)
	api.HandleFunc("GET /api/v1/worlds/{id}/property-keys", s.listPropertyKeys)
	api.HandleFunc("POST /api/v1/worlds/{id}/property-keys", s.createPropertyKey)

	// Entries & Tree & Context & PDF Export
	api.HandleFunc("GET /api/v1/worlds/{id}/tree", s.getWorldTree)
	api.HandleFunc("POST /api/v1/worlds/{id}/entries", s.createEntry)
	api.HandleFunc("GET /api/v1/entries/{id}", s.getEntry)
	api.HandleFunc("PATCH /api/v1/entries/{id}", s.updateEntry)
	api.HandleFunc("DELETE /api/v1/entries/{id}", s.deleteEntry)
	api.HandleFunc("POST /api/v1/entries/{id}/move", s.moveEntry)
	api.HandleFunc("GET /api/v1/entries/{id}/context", s.getEntryContext)
	api.HandleFunc("GET /api/v1/entries/{id}/export.pdf", s.exportEntryPDF)

	// Journals & PDF Export
	api.HandleFunc("GET /api/v1/worlds/{id}/journals", s.listJournals)
	api.HandleFunc("POST /api/v1/worlds/{id}/journals", s.createJournal)
	api.HandleFunc("GET /api/v1/journals/{id}", s.getJournal)
	api.HandleFunc("PATCH /api/v1/journals/{id}", s.updateJournal)
	api.HandleFunc("DELETE /api/v1/journals/{id}", s.deleteJournal)
	api.HandleFunc("GET /api/v1/journals/{id}/export.pdf", s.exportJournalPDF)

	// Maps & Pins
	api.HandleFunc("POST /api/v1/entries/{id}/map", s.attachEntryMap)
	api.HandleFunc("DELETE /api/v1/entries/{id}/map", s.detachEntryMap)
	api.HandleFunc("GET /api/v1/entries/{id}/pins", s.listEntryPins)
	api.HandleFunc("POST /api/v1/entries/{id}/pins", s.createPin)
	api.HandleFunc("PATCH /api/v1/pins/{id}", s.updatePin)
	api.HandleFunc("DELETE /api/v1/pins/{id}", s.deletePin)

	// Assets
	api.HandleFunc("POST /api/v1/worlds/{id}/assets", s.uploadAsset)
	api.HandleFunc("GET /api/v1/assets/{id}", s.serveAsset)

	// Search & World Export (ZIP & Full-World PDF)
	api.HandleFunc("GET /api/v1/worlds/{id}/search", s.searchWorld)
	api.HandleFunc("GET /api/v1/worlds/{id}/export.zip", s.exportWorldZip)
	api.HandleFunc("GET /api/v1/worlds/{id}/export.pdf", s.exportWorldPDF)

	// Settings & Database Backups
	api.HandleFunc("GET /api/v1/settings", s.getSettings)
	api.HandleFunc("PATCH /api/v1/settings", s.updateSettings)
	api.HandleFunc("POST /api/v1/settings/password", s.updatePassword)
	api.HandleFunc("POST /api/v1/settings/revoke-sessions", s.revokeAllSessions)
	api.HandleFunc("GET /api/v1/backups", s.listBackups)
	api.HandleFunc("POST /api/v1/backups/snapshot", s.createBackupSnapshot)
	api.HandleFunc("GET /api/v1/backups/{name}/download", s.downloadBackupSnapshot)
	api.HandleFunc("DELETE /api/v1/backups/{name}", s.deleteBackupSnapshot)

	mux.Handle("/api/v1/", s.Auth.Middleware(api))

	// Embedded SPA static files + client-side fallback
	mux.Handle("/", s.spaHandler())

	return withForwardedClientIP(withCORS(mux))
}

func withForwardedClientIP(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ip := auth.ClientIP(r); ip != "" {
			r.RemoteAddr = ip
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) spaHandler() http.Handler {
	fileServer := http.FileServer(http.FS(s.StaticFS))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			writeError(w, http.StatusNotFound, "endpoint not found")
			return
		}
		cleaned := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if cleaned == "" || cleaned == "." {
			cleaned = "index.html"
		}
		if f, err := s.StaticFS.Open(cleaned); err == nil {
			_ = f.Close()
			switch {
			case cleaned == "manifest.webmanifest":
				w.Header().Set("Content-Type", "application/manifest+json; charset=utf-8")
				w.Header().Set("Cache-Control", "no-cache")
			case cleaned == "sw.js" || cleaned == "index.html":
				w.Header().Set("Cache-Control", "no-cache")
			case strings.HasPrefix(cleaned, "assets/"):
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			}
			fileServer.ServeHTTP(w, r)
			return
		}
		// Fallback to index.html for SPA routes
		indexBytes, err := fs.ReadFile(s.StaticFS, "index.html")
		if err != nil {
			http.Error(w, "frontend bundle not built yet", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(indexBytes)
	})
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Credentials", "true")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(r.Body)
	return dec.Decode(dst)
}
