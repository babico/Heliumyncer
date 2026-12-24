package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"

	"heliumyncer/internal/server"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	sub := "serve"
	rest := args
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		sub = args[0]
		rest = args[1:]
	}
	switch sub {
	case "serve":
		return runServe(rest)
	case "version":
		fmt.Println(server.Version)
		return nil
	case "help", "--help", "-h":
		usage()
		return nil
	case "invite":
		return runInvite(rest)
	case "users":
		return runUsers(rest)
	case "devices":
		return runDevices(rest)
	case "revoke":
		return runRevoke(rest)
	case "delete-user":
		return runDeleteUser(rest)
	default:
		usage()
		return fmt.Errorf("unknown command: %s", sub)
	}
}

func usage() {
	fmt.Printf(`Heliumyncer %s — self-hosted end-to-end encrypted sync for Helium

Usage:
  helium-syncer [serve] [flags]      run the HTTP server (flags override HELIUM_SYNCER_* env)
  helium-syncer invite [--uses N] [--ttl 168h] [--data DIR]
  helium-syncer users [--data DIR]
  helium-syncer devices <username> [--data DIR]
  helium-syncer revoke <device-id> [--data DIR]
  helium-syncer delete-user <username> [--data DIR]
  helium-syncer version
  helium-syncer help

Serve flags:
  --addr              listen address (default 127.0.0.1:8080, env HELIUM_SYNCER_ADDR)
  --data              data directory (default per-OS, env HELIUM_SYNCER_DATA)
  --public-url        base URL devices use to reach the server
  --insecure-http     allow plain HTTP beyond localhost (LAN/Tailscale only)
  --trust-proxy       trust X-Forwarded-* from a reverse proxy
  --registration      invite | open | closed (default invite)
  --quota-mb          per-account storage quota in MB (default 1024)
  --history-days      history retention in days (default 90)
  --tls-cert/--tls-key  serve HTTPS directly
  --log-file          write logs to a file instead of stderr

Environment: HELIUM_SYNCER_ADDR, HELIUM_SYNCER_DATA, HELIUM_SYNCER_PUBLIC_URL,
HELIUM_SYNCER_INSECURE_HTTP, HELIUM_SYNCER_TRUST_PROXY,
HELIUM_SYNCER_REGISTRATION, HELIUM_SYNCER_QUOTA_MB,
HELIUM_SYNCER_HISTORY_DAYS, HELIUM_SYNCER_TLS_CERT, HELIUM_SYNCER_TLS_KEY,
HELIUM_SYNCER_LOG_FILE
`, server.Version)
}

func runServe(args []string) error {
	cfg, err := server.ParseServeArgs(args)
	if err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	s, err := server.New(cfg)
	if err != nil {
		return err
	}
	defer s.Close()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return s.Run(ctx)
}

func openCLI(args []string) (*server.Server, *flag.FlagSet, error) {
	cfg := server.DefaultConfig()
	fs := flag.NewFlagSet("cli", flag.ContinueOnError)
	fs.SetOutput(os.Stderr)
	fs.StringVar(&cfg.DataDir, "data", cfg.DataDir, "data directory")
	if err := fs.Parse(args); err != nil {
		return nil, nil, err
	}
	cfg.Addr = "127.0.0.1:8080"
	s, err := server.New(cfg)
	if err != nil {
		return nil, nil, err
	}
	return s, fs, nil
}

func runInvite(args []string) error {
	cfg := server.DefaultConfig()
	fs := flag.NewFlagSet("invite", flag.ContinueOnError)
	fs.StringVar(&cfg.DataDir, "data", cfg.DataDir, "data directory")
	uses := fs.Int("uses", 1, "how many accounts the invite may create")
	ttlStr := fs.String("ttl", "168h", "invite lifetime (0 = no expiry)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	ttl, err := server.ParseTTL(*ttlStr)
	if err != nil {
		return fmt.Errorf("invalid ttl: %w", err)
	}
	cfg.Addr = "127.0.0.1:8080"
	s, err := server.New(cfg)
	if err != nil {
		return err
	}
	defer s.Close()
	code, err := s.CreateInvite(*uses, ttl)
	if err != nil {
		return err
	}
	fmt.Println(code)
	return nil
}

func runUsers(args []string) error {
	cfg := server.DefaultConfig()
	fs := flag.NewFlagSet("users", flag.ContinueOnError)
	fs.StringVar(&cfg.DataDir, "data", cfg.DataDir, "data directory")
	if err := fs.Parse(args); err != nil {
		return err
	}
	cfg.Addr = "127.0.0.1:8080"
	s, err := server.New(cfg)
	if err != nil {
		return err
	}
	defer s.Close()
	var users []server.User
	if err := s.DB().Order("created_at asc").Find(&users).Error; err != nil {
		return err
	}
	if len(users) == 0 {
		fmt.Println("(no accounts yet)")
		return nil
	}
	for _, u := range users {
		fmt.Printf("%s\t%s\tused=%d/%d\tcreated=%s\n", u.Username, u.ID, u.UsedBytes, u.QuotaBytes, u.CreatedAt.UTC().Format(time.RFC3339))
	}
	return nil
}

func findUser(s *server.Server, username string) (*server.User, error) {
	username = strings.ToLower(strings.TrimSpace(username))
	var u server.User
	if err := s.DB().Where("username = ?", username).First(&u).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, fmt.Errorf("user not found: %s", username)
		}
		return nil, err
	}
	return &u, nil
}

func runDevices(args []string) error {
	cfg := server.DefaultConfig()
	fs := flag.NewFlagSet("devices", flag.ContinueOnError)
	fs.StringVar(&cfg.DataDir, "data", cfg.DataDir, "data directory")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() < 1 {
		return errors.New("usage: helium-syncer devices <username> [--data DIR]")
	}
	cfg.Addr = "127.0.0.1:8080"
	s, err := server.New(cfg)
	if err != nil {
		return err
	}
	defer s.Close()
	u, err := findUser(s, fs.Arg(0))
	if err != nil {
		return err
	}
	var devs []server.Device
	if err := s.DB().Where("user_id = ?", u.ID).Order("created_at asc").Find(&devs).Error; err != nil {
		return err
	}
	for _, d := range devs {
		fmt.Printf("%s\t%s\t%s\tlast_seen=%s\n", d.ID, d.Name, d.Platform, d.LastSeenAt.UTC().Format(time.RFC3339))
	}
	return nil
}

func runRevoke(args []string) error {
	cfg := server.DefaultConfig()
	fs := flag.NewFlagSet("revoke", flag.ContinueOnError)
	fs.StringVar(&cfg.DataDir, "data", cfg.DataDir, "data directory")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() < 1 {
		return errors.New("usage: helium-syncer revoke <device-id> [--data DIR]")
	}
	if _, err := uuid.Parse(fs.Arg(0)); err != nil {
		return errors.New("device id must be a UUID")
	}
	cfg.Addr = "127.0.0.1:8080"
	s, err := server.New(cfg)
	if err != nil {
		return err
	}
	defer s.Close()
	if err := s.RevokeDeviceByID(fs.Arg(0)); err != nil {
		return err
	}
	fmt.Println("revoked", fs.Arg(0))
	return nil
}

func runDeleteUser(args []string) error {
	cfg := server.DefaultConfig()
	fs := flag.NewFlagSet("delete-user", flag.ContinueOnError)
	fs.StringVar(&cfg.DataDir, "data", cfg.DataDir, "data directory")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() < 1 {
		return errors.New("usage: helium-syncer delete-user <username> [--data DIR]")
	}
	cfg.Addr = "127.0.0.1:8080"
	s, err := server.New(cfg)
	if err != nil {
		return err
	}
	defer s.Close()
	u, err := findUser(s, fs.Arg(0))
	if err != nil {
		return err
	}
	if err := s.DeleteUser(u.ID); err != nil {
		return err
	}
	fmt.Println("deleted user", u.Username)
	return nil
}
