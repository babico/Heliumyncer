package server

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"

	assets "heliumyncer"
)

// Server is the Heliumyncer HTTP backend.
type Server struct {
	cfg       Config
	db        *gorm.DB
	hub       *Hub
	log       *log.Logger
	logFile   *os.File
	extKey    *rsa.PrivateKey
	extKeyPEM []byte
	extID     string
	extVer    string
	publicURL string
	now       func() time.Time
	mux       *http.ServeMux

	crxMu    sync.Mutex
	crxKey   string
	crxBytes []byte

	loginMu  sync.Mutex
	attempts map[string][]time.Time
}

// New creates a Server, opens/migrates the database and prepares extension
// signing material.
func New(cfg Config) (*Server, error) {
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(cfg.DataDir, 0o700); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	db, err := OpenDB(filepath.Join(cfg.DataDir, "helium-syncer.db"))
	if err != nil {
		return nil, err
	}
	logger := log.New(os.Stderr, "", log.LstdFlags|log.LUTC)
	var logFile *os.File
	if cfg.LogFile != "" {
		if err := os.MkdirAll(filepath.Dir(cfg.LogFile), 0o700); err != nil {
			return nil, err
		}
		f, err := os.OpenFile(cfg.LogFile, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			return nil, fmt.Errorf("open log file: %w", err)
		}
		logFile = f
		logger = log.New(f, "", log.LstdFlags|log.LUTC)
	}
	key, pemBytes, extID, err := loadOrCreateExtensionKey(cfg.DataDir)
	if err != nil {
		return nil, err
	}
	extVer := embeddedExtensionVersion()
	s := &Server{
		cfg:       cfg,
		db:        db,
		hub:       NewHub(),
		log:       logger,
		logFile:   logFile,
		extKey:    key,
		extKeyPEM: pemBytes,
		extID:     extID,
		extVer:    extVer,
		publicURL: cfg.EffectivePublicURL(),
		now:       time.Now,
		attempts:  make(map[string][]time.Time),
	}
	s.routes()
	return s, nil
}

// DB exposes the GORM handle for CLI subcommands and tests.
func (s *Server) DB() *gorm.DB { return s.db }

// RevokeDeviceByID removes a device and its tokens/inbox/envelopes regardless
// of the current user (CLI admin path).
func (s *Server) RevokeDeviceByID(id string) error {
	return s.db.Transaction(func(tx *gorm.DB) error {
		var d Device
		if err := tx.First(&d, "id = ?", id).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND device_id = ?", d.UserID, id).Delete(&Token{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND to_device = ?", d.UserID, id).Delete(&InboxItem{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND to_device = ?", d.UserID, id).Delete(&Envelope{}).Error; err != nil {
			return err
		}
		return tx.Delete(&d).Error
	})
}

// DeleteUser removes a user and all associated rows.
func (s *Server) DeleteUser(userID string) error {
	return s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("user_id = ?", userID).Delete(&Token{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", userID).Delete(&Device{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", userID).Delete(&Entry{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", userID).Delete(&Snapshot{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", userID).Delete(&InboxItem{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", userID).Delete(&Envelope{}).Error; err != nil {
			return err
		}
		return tx.Where("id = ?", userID).Delete(&User{}).Error
	})
}

// Close releases resources held by the server.
func (s *Server) Close() error {
	if s.logFile != nil {
		_ = s.logFile.Close()
	}
	if s.db != nil {
		if sqlDB, err := s.db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	}
	return nil
}

// Handler returns the HTTP handler with CORS and security headers applied.
func (s *Server) Handler() http.Handler {
	return s.withMiddleware(s.mux)
}

func (s *Server) withMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Max-Age", "600")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) routes() {
	mux := http.NewServeMux()
	s.mux = mux

	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = io.WriteString(w, "ok\n")
	})
	mux.HandleFunc("GET /api/v1/info", s.handleInfo)

	// Authentication & account
	mux.HandleFunc("GET /api/v1/auth/salt", s.handleSalt)
	mux.HandleFunc("POST /api/v1/auth/register", s.handleRegister)
	mux.HandleFunc("POST /api/v1/auth/login", s.handleLogin)
	mux.HandleFunc("POST /api/v1/auth/logout", s.auth(s.handleLogout))
	mux.HandleFunc("POST /api/v1/auth/change-password", s.auth(s.handleChangePassword))
	mux.HandleFunc("GET /api/v1/me", s.auth(s.handleMe))

	// Devices & PQ key envelopes
	mux.HandleFunc("GET /api/v1/devices", s.auth(s.handleDevices))
	mux.HandleFunc("DELETE /api/v1/devices/{id}", s.auth(s.handleDeleteDevice))
	mux.HandleFunc("POST /api/v1/keys/envelopes", s.auth(s.handleCreateEnvelope))
	mux.HandleFunc("GET /api/v1/keys/envelopes", s.auth(s.handleListEnvelopes))
	mux.HandleFunc("DELETE /api/v1/keys/envelopes/{id}", s.auth(s.handleDeleteEnvelope))

	// Sync log, long-poll watch, snapshots/versions, inbox
	mux.HandleFunc("POST /api/v1/sync/append", s.auth(s.handleAppend))
	mux.HandleFunc("GET /api/v1/sync/changes", s.auth(s.handleChanges))
	mux.HandleFunc("GET /api/v1/sync/watch", s.auth(s.handleWatch))
	mux.HandleFunc("GET /api/v1/sync/state", s.auth(s.handleState))
	mux.HandleFunc("POST /api/v1/snapshots", s.auth(s.handleCreateSnapshot))
	mux.HandleFunc("GET /api/v1/snapshots", s.auth(s.handleListSnapshots))
	mux.HandleFunc("GET /api/v1/snapshots/{id}", s.auth(s.handleGetSnapshot))
	mux.HandleFunc("DELETE /api/v1/snapshots/{id}", s.auth(s.handleDeleteSnapshot))
	mux.HandleFunc("POST /api/v1/inbox", s.auth(s.handleCreateInbox))
	mux.HandleFunc("GET /api/v1/inbox", s.auth(s.handleListInbox))
	mux.HandleFunc("DELETE /api/v1/inbox/{id}", s.auth(s.handleDeleteInbox))

	// Extension distribution & install page
	mux.HandleFunc("GET /ext/update.xml", s.handleUpdateXML)
	mux.HandleFunc("GET /ext/helium-syncer.crx", s.handleCRX)
	mux.HandleFunc("GET /ext/helium-syncer.zip", s.handleExtensionZip)
	mux.HandleFunc("GET /ext/helper/{target}", s.handleHelperDownload)
	mux.HandleFunc("GET /scripts/tweak.ps1", s.handleTweakPS1)
	mux.HandleFunc("GET /scripts/tweak.sh", s.handleTweakSH)
	mux.HandleFunc("GET /install", s.handleInstallPage)
	mux.HandleFunc("GET /{$}", s.handleRoot)
	mux.HandleFunc("GET /favicon.ico", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
}

// Run starts listening and blocks until ctx is cancelled. It sets up a fresh
// first-account invite while no accounts exist and runs the maintenance loop.
func (s *Server) Run(ctx context.Context) error {
	var userCount int64
	if err := s.db.Model(&User{}).Count(&userCount).Error; err != nil {
		return err
	}
	if userCount == 0 {
		code, err := s.createInvite(1, 24*time.Hour)
		if err == nil {
			s.log.Printf("Heliumyncer is ready. No accounts yet.")
			s.log.Printf("Invite code for the first account: %s", code)
		}
	}
	s.log.Printf("helium-syncer listening addr=%s url=%s version=%s extension=%s",
		s.cfg.Addr, s.publicURL, Version, s.extID)
	if s.publicURL != "" && strings.HasPrefix(s.publicURL, "http://") && !isLocalHost(hostOfURL(s.publicURL)) {
		s.log.Printf("WARN serving plain HTTP beyond localhost (--insecure-http): only use on a trusted LAN/Tailscale network. Data stays end-to-end encrypted, but sign-in tokens could be intercepted.")
	}
	s.log.Printf("Connect Helium from another device: %s/install", s.publicURL)

	go s.maintenance(ctx)

	httpSrv := &http.Server{
		Addr:              s.cfg.Addr,
		Handler:           s.Handler(),
		ReadHeaderTimeout: 15 * time.Second,
	}
	ln, err := net.Listen("tcp", s.cfg.Addr)
	if err != nil {
		return err
	}
	errCh := make(chan error, 1)
	go func() {
		var serveErr error
		if s.cfg.TLSCert != "" && s.cfg.TLSKey != "" {
			serveErr = httpSrv.ServeTLS(ln, s.cfg.TLSCert, s.cfg.TLSKey)
		} else {
			serveErr = httpSrv.Serve(ln)
		}
		if errors.Is(serveErr, http.ErrServerClosed) {
			serveErr = nil
		}
		errCh <- serveErr
	}()

	select {
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = httpSrv.Shutdown(shutdownCtx)
		return <-errCh
	case err := <-errCh:
		return err
	}
}

func (s *Server) maintenance(ctx context.Context) {
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	s.runMaintenanceOnce()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.runMaintenanceOnce()
		}
	}
}

func (s *Server) runMaintenanceOnce() {
	now := s.now()
	// Expired invites, inbox items and envelopes.
	_ = s.db.Where("expires_at IS NOT NULL AND expires_at < ?", now).Delete(&Invite{}).Error
	_ = s.db.Where("expires_at < ?", now).Delete(&InboxItem{}).Error
	// History retention per user.
	var users []User
	if err := s.db.Find(&users).Error; err == nil {
		for i := range users {
			u := &users[i]
			if u.HistoryDays <= 0 {
				continue
			}
			cutoff := now.Add(-time.Duration(u.HistoryDays) * 24 * time.Hour)
			var old []Entry
			if err := s.db.Where("user_id = ? AND collection = ? AND created_at < ?", u.ID, "history", cutoff).Find(&old).Error; err != nil {
				continue
			}
			if len(old) == 0 {
				continue
			}
			var freed int64
			for _, e := range old {
				freed += int64(e.Size)
			}
			if err := s.db.Where("user_id = ? AND collection = ? AND created_at < ?", u.ID, "history", cutoff).Delete(&Entry{}).Error; err == nil {
				s.adjustUsed(u.ID, -freed)
			}
		}
	}
}

func (s *Server) handleInfo(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"service":          "helium-syncer",
		"version":          Version,
		"protocol":         ProtocolVersion,
		"registration":     s.cfg.Registration,
		"publicUrl":        s.publicURL,
		"extensionId":      s.extID,
		"extensionVersion": s.extVer,
		"pq": map[string]string{
			"kem":    "hybrid-x25519-mlkem768",
			"cipher": "AES-256-GCM",
			"kdf":    "PBKDF2-SHA256 + HKDF-SHA256",
		},
		"features": []string{
			"bookmarks", "history", "open_tabs", "send_tab", "live_tabs", "tab_groups",
			"sessions", "extensions", "extension_install", "extension_settings",
			"reading_list", "settings", "versions", "e2ee_pq_ready",
		},
	})
}

// ---------- small HTTP helpers ----------

type ctxKey int

const authKey ctxKey = 1

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{
		"error": map[string]string{"code": code, "message": message},
	})
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	ct := r.Header.Get("Content-Type")
	if ct != "" && !strings.HasPrefix(strings.ToLower(ct), "application/json") {
		return fmt.Errorf("content-type must be application/json")
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<20))
	if err := dec.Decode(dst); err != nil {
		return err
	}
	// Ensure there is no trailing garbage.
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		return errors.New("request body must contain a single JSON object")
	}
	return nil
}

func randomBytes(n int) ([]byte, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return nil, err
	}
	return b, nil
}

func b64(b []byte) string { return base64.StdEncoding.EncodeToString(b) }

func hashHex(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

func hostOfURL(raw string) string {
	raw = strings.TrimPrefix(strings.TrimPrefix(raw, "http://"), "https://")
	if i := strings.IndexAny(raw, "/:"); i >= 0 {
		raw = raw[:i]
	}
	return raw
}

// embeddedExtensionFiles returns the extension FS, manifest version.
func embeddedExtensionVersion() string {
	b, err := assets.ExtensionFiles.ReadFile("extension/manifest.json")
	if err != nil {
		return "0.0.0"
	}
	var m struct {
		Version string `json:"version"`
	}
	if json.Unmarshal(b, &m) != nil || m.Version == "" {
		return "0.0.0"
	}
	return m.Version
}
