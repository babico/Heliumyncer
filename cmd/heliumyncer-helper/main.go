// Command heliumyncer-helper is the local native messaging host for the
// Heliumyncer browser extension.
//
// It speaks Chrome/Helium native messaging framing (uint32 little-endian
// length prefix + JSON) on stdin/stdout: reading and staging Helium profile
// preferences, exporting/restoring extension storage directories, and staging
// files. Staged changes are applied by a detached watcher process after the
// browser exits.
//
// Logs go to stderr only; stdout carries protocol frames exclusively.
package main

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"time"
)

const (
	helperVersion   = "0.2.0"
	maxMessageBytes = 64 << 20
	maxReadChunk    = 524288
)

var (
	extIDRe    = regexp.MustCompile(`^[a-p]{32}$`)
	safeBaseRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)
)

func main() {
	args := os.Args[1:]
	if len(args) > 0 && args[0] == "watch" {
		os.Exit(runWatcher(args[1:]))
	}
	runNativeHost()
}

func logf(format string, args ...any) {
	fmt.Fprintf(os.Stderr, "[heliumyncer-helper] %s %s\n", time.Now().UTC().Format(time.RFC3339), fmt.Sprintf(format, args...))
}

// ---------- native messaging framing ----------

func runNativeHost() {
	// Extra arguments passed by Chromium (origin, --parent-window=...) are
	// intentionally ignored.
	in := bufio.NewReader(os.Stdin)
	for {
		var hdr [4]byte
		if _, err := io.ReadFull(in, hdr[:]); err != nil {
			if !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
				logf("read request header: %v", err)
			}
			return
		}
		n := binary.LittleEndian.Uint32(hdr[:])
		if n == 0 {
			if err := writeFrame(os.Stdout, mustJSON(errResp("bad_request", "empty message"))); err != nil {
				logf("write response: %v", err)
				return
			}
			continue
		}
		if n > maxMessageBytes {
			_ = writeFrame(os.Stdout, mustJSON(errResp("bad_request", fmt.Sprintf("message too large: %d bytes", n))))
			return
		}
		payload := make([]byte, n)
		if _, err := io.ReadFull(in, payload); err != nil {
			logf("read request body: %v", err)
			return
		}
		resp := handleMessage(payload)
		if err := writeFrame(os.Stdout, resp); err != nil {
			logf("write response: %v", err)
			return
		}
	}
}

func writeFrame(w io.Writer, payload []byte) error {
	var hdr [4]byte
	binary.LittleEndian.PutUint32(hdr[:], uint32(len(payload)))
	if _, err := w.Write(hdr[:]); err != nil {
		return err
	}
	_, err := w.Write(payload)
	return err
}

// ---------- request dispatch ----------

type request struct {
	Action string          `json:"action"`
	ID     string          `json:"id"`
	Path   string          `json:"path"`
	Offset int64           `json:"offset"`
	Length int             `json:"length"`
	Base64 string          `json:"base64"`
	Prefs  json.RawMessage `json:"prefs"`
}

func handleMessage(raw []byte) (out []byte) {
	defer func() {
		if r := recover(); r != nil {
			logf("panic handling request: %v", r)
			out = mustJSON(errResp("internal_error", fmt.Sprintf("panic: %v", r)))
		}
	}()
	var req request
	if err := json.Unmarshal(raw, &req); err != nil {
		return mustJSON(errResp("bad_request", "invalid JSON: "+err.Error()))
	}
	return mustJSON(dispatch(&req))
}

func dispatch(req *request) map[string]any {
	switch req.Action {
	case "ping":
		return actionPing()
	case "prefs.get":
		return actionPrefsGet()
	case "prefs.stage":
		return actionPrefsStage(req.Prefs)
	case "extsettings.list":
		return actionExtList()
	case "extsettings.export":
		return actionExtExport(req.ID)
	case "file.read":
		return actionFileRead(req.Path, req.Offset, req.Length)
	case "file.write":
		return actionFileWrite(req.Path, req.Offset, req.Base64)
	case "extsettings.stage":
		return actionExtStage(req.ID)
	case "pending.list":
		return actionPendingList()
	case "pending.clear":
		return actionPendingClear()
	default:
		return errResp("bad_request", fmt.Sprintf("unknown action %q", req.Action))
	}
}

func errResp(code, msg string) map[string]any {
	return map[string]any{"ok": false, "code": code, "error": msg}
}

func okResp(fields map[string]any) map[string]any {
	if fields == nil {
		fields = map[string]any{}
	}
	fields["ok"] = true
	return fields
}

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		return []byte(`{"ok":false,"code":"internal_error","error":"marshal response"}`)
	}
	return b
}

// ---------- configuration & paths ----------

type fileConfig struct {
	DataDir  string `json:"dataDir"`
	StateDir string `json:"stateDir,omitempty"`
}

type resolvedPaths struct {
	ConfigPath string
	DataDir    string
	StateDir   string
}

func defaultConfigDir() (string, error) {
	switch runtime.GOOS {
	case "windows":
		if v := os.Getenv("LOCALAPPDATA"); v != "" {
			return filepath.Join(v, "Heliumyncer"), nil
		}
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(home, "AppData", "Local", "Heliumyncer"), nil
	case "darwin":
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(home, "Library", "Application Support", "Heliumyncer"), nil
	default:
		if v := os.Getenv("XDG_DATA_HOME"); v != "" {
			return filepath.Join(v, "heliumyncer"), nil
		}
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(home, ".local", "share", "heliumyncer"), nil
	}
}

func expandHome(p string) string {
	if p == "~" || strings.HasPrefix(p, "~/") || strings.HasPrefix(p, `~\`) {
		if home, err := os.UserHomeDir(); err == nil {
			if p == "~" {
				return home
			}
			return filepath.Join(home, p[2:])
		}
	}
	return p
}

func resolvePaths() (*resolvedPaths, error) {
	cfgDir, err := defaultConfigDir()
	if err != nil {
		return nil, err
	}
	cfgPath := strings.TrimSpace(os.Getenv("HELIUMYNCER_CONFIG"))
	if cfgPath == "" {
		cfgPath = filepath.Join(cfgDir, "config.json")
	}
	var fc fileConfig
	b, err := os.ReadFile(cfgPath)
	switch {
	case err == nil:
		if len(bytes.TrimSpace(b)) > 0 {
			if err := json.Unmarshal(b, &fc); err != nil {
				return nil, fmt.Errorf("parse config %s: %w", cfgPath, err)
			}
		}
	case errors.Is(err, os.ErrNotExist):
		// No config; best-effort data dir guess below.
	default:
		return nil, fmt.Errorf("read config %s: %w", cfgPath, err)
	}

	cfgBase := filepath.Dir(cfgPath)
	dataDir := strings.TrimSpace(expandHome(fc.DataDir))
	if dataDir != "" && !filepath.IsAbs(dataDir) {
		dataDir = filepath.Join(cfgBase, dataDir)
	}
	if dataDir == "" {
		dataDir = guessDataDir()
	}
	stateDir := strings.TrimSpace(expandHome(os.Getenv("HELIUMYNCER_STATE_DIR")))
	if stateDir == "" {
		stateDir = strings.TrimSpace(expandHome(fc.StateDir))
		if stateDir != "" && !filepath.IsAbs(stateDir) {
			stateDir = filepath.Join(cfgBase, stateDir)
		}
	}
	if stateDir == "" {
		stateDir = filepath.Join(cfgDir, "state")
	}
	res := &resolvedPaths{ConfigPath: cfgPath, StateDir: filepath.Clean(stateDir)}
	if dataDir != "" {
		res.DataDir = filepath.Clean(dataDir)
	}
	return res, nil
}

func guessDataDir() string {
	var candidates []string
	switch runtime.GOOS {
	case "windows":
		if v := os.Getenv("LOCALAPPDATA"); v != "" {
			candidates = append(candidates,
				filepath.Join(v, "imput", "Helium", "User Data"),
				filepath.Join(v, "Helium", "User Data"),
			)
		}
	case "darwin":
		if home, err := os.UserHomeDir(); err == nil {
			candidates = append(candidates,
				filepath.Join(home, "Library", "Application Support", "Helium"),
				filepath.Join(home, "Library", "Application Support", "imput", "Helium"),
			)
		}
	default:
		if home, err := os.UserHomeDir(); err == nil {
			candidates = append(candidates,
				filepath.Join(home, ".config", "helium"),
				filepath.Join(home, ".config", "Helium"),
				filepath.Join(home, ".config", "imput", "Helium"),
			)
		}
	}
	for _, c := range candidates {
		if fi, err := os.Stat(filepath.Join(c, "Local State")); err == nil && !fi.IsDir() {
			return c
		}
	}
	for _, c := range candidates {
		if fi, err := os.Stat(c); err == nil && fi.IsDir() {
			return c
		}
	}
	return ""
}

func readProfile(dataDir string) string {
	if dataDir == "" {
		return "Default"
	}
	b, err := os.ReadFile(filepath.Join(dataDir, "Local State"))
	if err != nil {
		return "Default"
	}
	var ls struct {
		Profile struct {
			LastUsed string `json:"last_used"`
		} `json:"profile"`
	}
	if err := json.Unmarshal(b, &ls); err != nil {
		return "Default"
	}
	return sanitizeProfile(ls.Profile.LastUsed)
}

func sanitizeProfile(name string) string {
	name = strings.TrimSpace(name)
	if name == "" || name == "." || name == ".." || strings.ContainsAny(name, `/\`) || strings.ContainsRune(name, 0) {
		return "Default"
	}
	return name
}

func profileRoot(dataDir string) string {
	if dataDir == "" {
		return ""
	}
	return filepath.Join(dataDir, readProfile(dataDir))
}

func validateExtID(id string) error {
	if !extIDRe.MatchString(id) {
		return errors.New("invalid extension id (expected 32 chars a-p)")
	}
	return nil
}

// ---------- preferences ----------

type prefs struct {
	Homepage          string   `json:"homepage"`
	HomepageIsNewTab  bool     `json:"homepageIsNewTab"`
	ShowHomeButton    *bool    `json:"showHomeButton"`
	RestoreOnStartup  float64  `json:"restoreOnStartup"`
	StartupURLs       []string `json:"startupUrls"`
	DownloadDir       string   `json:"downloadDir"`
	PromptForDownload bool     `json:"promptForDownload"`
}

// prefsPatch is a partial update: nil fields are left untouched.
type prefsPatch struct {
	Homepage          *string   `json:"homepage,omitempty"`
	HomepageIsNewTab  *bool     `json:"homepageIsNewTab,omitempty"`
	ShowHomeButton    *bool     `json:"showHomeButton,omitempty"`
	RestoreOnStartup  *float64  `json:"restoreOnStartup,omitempty"`
	StartupURLs       *[]string `json:"startupUrls,omitempty"`
	DownloadDir       *string   `json:"downloadDir,omitempty"`
	PromptForDownload *bool     `json:"promptForDownload,omitempty"`
}

func readPrefsFile(path string) (map[string]any, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return map[string]any{}, nil
	}
	if err != nil {
		return nil, err
	}
	if len(bytes.TrimSpace(b)) == 0 {
		return map[string]any{}, nil
	}
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.UseNumber()
	var m map[string]any
	if err := dec.Decode(&m); err != nil {
		return nil, fmt.Errorf("parse Preferences: %w", err)
	}
	if m == nil {
		m = map[string]any{}
	}
	return m, nil
}

func prefsFromMap(m map[string]any) prefs {
	p := prefs{
		RestoreOnStartup: 1,
		StartupURLs:      []string{},
	}
	if v, ok := m["homepage"].(string); ok {
		p.Homepage = v
	}
	if v, ok := m["homepage_is_newtabpage"].(bool); ok {
		p.HomepageIsNewTab = v
	}
	if v, ok := nestedGet(m, "browser", "show_home_button"); ok {
		if b, ok := v.(bool); ok {
			bb := b
			p.ShowHomeButton = &bb
		}
	}
	if v, ok := nestedGet(m, "session", "restore_on_startup"); ok {
		if f, ok := toFloat(v); ok {
			p.RestoreOnStartup = f
		}
	}
	if v, ok := nestedGet(m, "session", "startup_urls"); ok {
		if arr, ok := v.([]any); ok {
			urls := make([]string, 0, len(arr))
			for _, it := range arr {
				if s, ok := it.(string); ok {
					urls = append(urls, s)
				}
			}
			p.StartupURLs = urls
		}
	}
	if v, ok := nestedGet(m, "download", "default_directory"); ok {
		if s, ok := v.(string); ok {
			p.DownloadDir = s
		}
	}
	if v, ok := nestedGet(m, "download", "prompt_for_download"); ok {
		if b, ok := v.(bool); ok {
			p.PromptForDownload = b
		}
	}
	return p
}

func nestedGet(m map[string]any, keys ...string) (any, bool) {
	var cur any = m
	for _, k := range keys {
		mm, ok := cur.(map[string]any)
		if !ok {
			return nil, false
		}
		cur, ok = mm[k]
		if !ok {
			return nil, false
		}
	}
	return cur, true
}

func ensureMap(m map[string]any, key string) map[string]any {
	if v, ok := m[key].(map[string]any); ok {
		return v
	}
	nm := map[string]any{}
	m[key] = nm
	return nm
}

func toFloat(v any) (float64, bool) {
	switch n := v.(type) {
	case json.Number:
		f, err := n.Float64()
		return f, err == nil
	case float64:
		return n, true
	case float32:
		return float64(n), true
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	}
	return 0, false
}

func decodePrefsPatch(raw json.RawMessage) (*prefsPatch, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || string(trimmed) == "null" {
		return nil, errors.New("missing prefs object")
	}
	var patch prefsPatch
	if err := json.Unmarshal(trimmed, &patch); err != nil {
		return nil, fmt.Errorf("invalid prefs: %w", err)
	}
	return &patch, nil
}

func stagePrefs(stateDir string, patch *prefsPatch) error {
	pendingDir := filepath.Join(stateDir, "pending")
	if err := os.MkdirAll(pendingDir, 0o700); err != nil {
		return err
	}
	path := filepath.Join(pendingDir, "prefs.json")
	var merged prefsPatch
	if b, err := os.ReadFile(path); err == nil {
		_ = json.Unmarshal(b, &merged)
	}
	if merged.StartupURLs != nil && *merged.StartupURLs == nil {
		empty := []string{}
		merged.StartupURLs = &empty
	}
	if patch.Homepage != nil {
		v := *patch.Homepage
		merged.Homepage = &v
	}
	if patch.HomepageIsNewTab != nil {
		v := *patch.HomepageIsNewTab
		merged.HomepageIsNewTab = &v
	}
	if patch.ShowHomeButton != nil {
		v := *patch.ShowHomeButton
		merged.ShowHomeButton = &v
	}
	if patch.RestoreOnStartup != nil {
		v := *patch.RestoreOnStartup
		merged.RestoreOnStartup = &v
	}
	if patch.StartupURLs != nil {
		urls := make([]string, len(*patch.StartupURLs))
		copy(urls, *patch.StartupURLs)
		merged.StartupURLs = &urls
	}
	if patch.DownloadDir != nil {
		v := *patch.DownloadDir
		merged.DownloadDir = &v
	}
	if patch.PromptForDownload != nil {
		v := *patch.PromptForDownload
		merged.PromptForDownload = &v
	}
	data, err := json.Marshal(merged)
	if err != nil {
		return err
	}
	return writeFileAtomic(path, data, 0o600)
}

// ---------- actions ----------

func actionPing() map[string]any {
	p, err := resolvePaths()
	if err != nil {
		return errResp("config_error", err.Error())
	}
	hasPrefs, extIDs := pendingState(p.StateDir)
	return okResp(map[string]any{
		"version":        helperVersion,
		"os":             runtime.GOOS,
		"arch":           runtime.GOARCH,
		"dataDir":        p.DataDir,
		"profile":        readProfile(p.DataDir),
		"browserRunning": browserRunning(p.DataDir),
		"pending": map[string]any{
			"prefs":      hasPrefs,
			"extensions": extIDs,
		},
	})
}

func actionPrefsGet() map[string]any {
	p, err := resolvePaths()
	if err != nil {
		return errResp("config_error", err.Error())
	}
	if p.DataDir == "" {
		return errResp("no_data_dir", "Helium data directory not found; set dataDir in config.json")
	}
	m, err := readPrefsFile(filepath.Join(profileRoot(p.DataDir), "Preferences"))
	if err != nil {
		return errResp("prefs_read", err.Error())
	}
	return okResp(map[string]any{"prefs": prefsFromMap(m)})
}

func actionPrefsStage(raw json.RawMessage) map[string]any {
	patch, err := decodePrefsPatch(raw)
	if err != nil {
		return errResp("bad_request", err.Error())
	}
	p, err := resolvePaths()
	if err != nil {
		return errResp("config_error", err.Error())
	}
	if p.DataDir == "" {
		return errResp("no_data_dir", "Helium data directory not found; set dataDir in config.json")
	}
	if err := stagePrefs(p.StateDir, patch); err != nil {
		return errResp("io_error", err.Error())
	}
	if err := spawnWatcherFunc(p.StateDir, p.DataDir); err != nil {
		return errResp("watcher_error", "spawn watcher: "+err.Error())
	}
	return okResp(map[string]any{"staged": true})
}

func actionPendingList() map[string]any {
	p, err := resolvePaths()
	if err != nil {
		return errResp("config_error", err.Error())
	}
	hasPrefs, extIDs := pendingState(p.StateDir)
	return okResp(map[string]any{"prefs": hasPrefs, "extensions": extIDs})
}

func actionPendingClear() map[string]any {
	p, err := resolvePaths()
	if err != nil {
		return errResp("config_error", err.Error())
	}
	if err := clearPending(p.StateDir); err != nil {
		return errResp("io_error", err.Error())
	}
	return okResp(nil)
}

// pendingState reports whether prefs are pending and which extension ids have
// pending archives. The extensions slice is always non-nil.
func pendingState(stateDir string) (bool, []string) {
	hasPrefs := false
	if fi, err := os.Stat(filepath.Join(stateDir, "pending", "prefs.json")); err == nil && fi.Mode().IsRegular() {
		hasPrefs = true
	}
	ids := []string{}
	entries, err := os.ReadDir(filepath.Join(stateDir, "pending"))
	if err == nil {
		for _, e := range entries {
			if e.IsDir() {
				continue
			}
			name := e.Name()
			if !strings.HasPrefix(name, "ext-") || !strings.HasSuffix(name, ".zip") {
				continue
			}
			id := strings.TrimSuffix(strings.TrimPrefix(name, "ext-"), ".zip")
			if extIDRe.MatchString(id) {
				ids = append(ids, id)
			}
		}
	}
	sort.Strings(ids)
	return hasPrefs, ids
}

func hasPending(stateDir string) bool {
	hasPrefs, ids := pendingState(stateDir)
	return hasPrefs || len(ids) > 0
}

func clearPending(stateDir string) error {
	pendingDir := filepath.Join(stateDir, "pending")
	entries, err := os.ReadDir(pendingDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		if err := os.Remove(filepath.Join(pendingDir, e.Name())); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return nil
}

// writeFileAtomic writes data to path via a temp file + rename in the same
// directory, preserving the existing file mode when present.
func writeFileAtomic(path string, data []byte, defaultMode os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	mode := defaultMode
	if st, err := os.Stat(path); err == nil {
		mode = st.Mode().Perm()
	}
	tmp, err := os.CreateTemp(dir, ".heliumyncer-tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	fail := func(e error) error {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return e
	}
	if _, err := tmp.Write(data); err != nil {
		return fail(err)
	}
	if err := tmp.Sync(); err != nil {
		return fail(err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Chmod(tmpName, mode); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return nil
}
