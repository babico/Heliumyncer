package server

import (
	"errors"
	"flag"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// Version is the server/protocol build version. It can be overridden with
// -ldflags "-X heliumyncer/internal/server.Version=...".
var Version = "0.1.0"

// ProtocolVersion is bumped whenever the wire API changes incompatibly.
const ProtocolVersion = 1

// Config holds all runtime configuration. Flags override environment
// variables, which override built-in defaults.
type Config struct {
	Addr         string
	DataDir      string
	PublicURL    string
	InsecureHTTP bool
	TrustProxy   bool
	Registration string // invite | open | closed
	QuotaMB      int64
	HistoryDays  int
	TLSCert      string
	TLSKey       string
	LogFile      string
}

// DefaultDataDir returns the per-user data directory for the current OS.
func DefaultDataDir() string {
	switch runtime.GOOS {
	case "windows":
		if v := os.Getenv("LOCALAPPDATA"); v != "" {
			return filepath.Join(v, "helium-syncer")
		}
	case "darwin":
		if home, err := os.UserHomeDir(); err == nil {
			return filepath.Join(home, "Library", "Application Support", "helium-syncer")
		}
	default:
		if home, err := os.UserHomeDir(); err == nil {
			return filepath.Join(home, ".local", "share", "helium-syncer")
		}
	}
	return "helium-syncer-data"
}

func envString(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func envBool(key string, def bool) bool {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return def
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return def
	}
	return b
}

func envInt64(key string, def int64) int64 {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return def
	}
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil {
		return def
	}
	return n
}

// DefaultConfig returns defaults, including HELIUM_SYNCER_* environment vars.
func DefaultConfig() Config {
	return Config{
		Addr:         envString("HELIUM_SYNCER_ADDR", "127.0.0.1:8080"),
		DataDir:      envString("HELIUM_SYNCER_DATA", DefaultDataDir()),
		PublicURL:    strings.TrimRight(envString("HELIUM_SYNCER_PUBLIC_URL", ""), "/"),
		InsecureHTTP: envBool("HELIUM_SYNCER_INSECURE_HTTP", false),
		TrustProxy:   envBool("HELIUM_SYNCER_TRUST_PROXY", false),
		Registration: strings.ToLower(envString("HELIUM_SYNCER_REGISTRATION", "invite")),
		QuotaMB:      envInt64("HELIUM_SYNCER_QUOTA_MB", 1024),
		HistoryDays:  int(envInt64("HELIUM_SYNCER_HISTORY_DAYS", 90)),
		TLSCert:      envString("HELIUM_SYNCER_TLS_CERT", ""),
		TLSKey:       envString("HELIUM_SYNCER_TLS_KEY", ""),
		LogFile:      envString("HELIUM_SYNCER_LOG_FILE", ""),
	}
}

// ParseServeArgs parses serve flags on top of env/default values.
func ParseServeArgs(args []string) (Config, error) {
	cfg := DefaultConfig()
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	fs.SetOutput(os.Stderr)
	fs.StringVar(&cfg.Addr, "addr", cfg.Addr, "listen address (env HELIUM_SYNCER_ADDR)")
	fs.StringVar(&cfg.DataDir, "data", cfg.DataDir, "data directory (env HELIUM_SYNCER_DATA)")
	fs.StringVar(&cfg.PublicURL, "public-url", cfg.PublicURL, "public base URL devices use to reach the server")
	fs.BoolVar(&cfg.InsecureHTTP, "insecure-http", cfg.InsecureHTTP, "allow plain HTTP beyond localhost (LAN/Tailscale only)")
	fs.BoolVar(&cfg.TrustProxy, "trust-proxy", cfg.TrustProxy, "trust X-Forwarded-* from a reverse proxy")
	fs.StringVar(&cfg.Registration, "registration", cfg.Registration, "registration mode: invite, open, closed")
	fs.Int64Var(&cfg.QuotaMB, "quota-mb", cfg.QuotaMB, "per-account storage quota in MB")
	fs.IntVar(&cfg.HistoryDays, "history-days", cfg.HistoryDays, "default history retention in days")
	fs.StringVar(&cfg.TLSCert, "tls-cert", cfg.TLSCert, "TLS certificate file (PEM)")
	fs.StringVar(&cfg.TLSKey, "tls-key", cfg.TLSKey, "TLS private key file (PEM)")
	fs.StringVar(&cfg.LogFile, "log-file", cfg.LogFile, "optional log file (default stderr)")
	if err := fs.Parse(args); err != nil {
		return cfg, err
	}
	if fs.NArg() > 0 {
		return cfg, fmt.Errorf("unexpected argument: %s", fs.Arg(0))
	}
	cfg.PublicURL = strings.TrimRight(strings.TrimSpace(cfg.PublicURL), "/")
	return cfg, cfg.Validate()
}

// Validate checks config invariants before the server starts.
func (c *Config) Validate() error {
	if c.Addr == "" {
		return errors.New("addr must not be empty")
	}
	if c.DataDir == "" {
		return errors.New("data directory must not be empty")
	}
	switch c.Registration {
	case "invite", "open", "closed":
	default:
		return fmt.Errorf("invalid registration mode %q (want invite, open or closed)", c.Registration)
	}
	if c.QuotaMB <= 0 {
		return errors.New("quota-mb must be positive")
	}
	if c.HistoryDays < 0 {
		return errors.New("history-days must not be negative")
	}
	if (c.TLSCert == "") != (c.TLSKey == "") {
		return errors.New("tls-cert and tls-key must be set together")
	}
	local := isLocalAddr(c.Addr)
	hasTLS := c.TLSCert != "" && c.TLSKey != ""
	if c.PublicURL != "" {
		u, err := url.Parse(c.PublicURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return fmt.Errorf("invalid public-url %q", c.PublicURL)
		}
		if u.Scheme == "http" && !local && !c.InsecureHTTP {
			return errors.New("public-url uses http:// beyond localhost; pass --insecure-http only on a trusted LAN/Tailscale network")
		}
		if u.Scheme == "http" && !local && c.InsecureHTTP && !isPrivateHost(u.Hostname()) && u.Hostname() != "localhost" {
			// Still allowed with the explicit flag, just a warning at runtime.
		}
	} else {
		if !local {
			return errors.New("--public-url is required when listening beyond localhost")
		}
		if !hasTLS && !c.TrustProxy && !c.InsecureHTTP {
			// localhost default is fine over http
		}
	}
	if !local && !hasTLS && !c.TrustProxy && !c.InsecureHTTP {
		return errors.New("refusing plain HTTP beyond localhost without --insecure-http (or --trust-proxy/--tls-cert)")
	}
	return nil
}

func isLocalAddr(addr string) bool {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return false
	}
	host = strings.ToLower(strings.Trim(host, "[]"))
	return host == "127.0.0.1" || host == "localhost" || host == "::1"
}

func isLocalHost(h string) bool {
	h = strings.ToLower(strings.Trim(h, "[]"))
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

func isPrivateHost(h string) bool {
	h = strings.ToLower(strings.Trim(h, "[]"))
	if h == "localhost" || strings.HasSuffix(h, ".local") || strings.HasSuffix(h, ".localhost") {
		return true
	}
	ip := net.ParseIP(h)
	if ip == nil {
		return false
	}
	return ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast()
}

// EffectivePublicURL returns the externally visible base URL.
func (c Config) EffectivePublicURL() string {
	if c.PublicURL != "" {
		return c.PublicURL
	}
	u := url.URL{Scheme: "http", Host: c.Addr}
	if strings.HasPrefix(c.Addr, ":") {
		u.Host = "127.0.0.1" + c.Addr
	}
	return strings.TrimRight(u.String(), "/")
}

// ParseDurationOrExpiry parses a TTL such as 168h; "0" or empty means no expiry.
func ParseTTL(s string) (*time.Time, error) {
	s = strings.TrimSpace(s)
	if s == "" || s == "0" {
		return nil, nil
	}
	d, err := time.ParseDuration(s)
	if err != nil {
		return nil, err
	}
	if d <= 0 {
		return nil, nil
	}
	t := time.Now().Add(d)
	return &t, nil
}
