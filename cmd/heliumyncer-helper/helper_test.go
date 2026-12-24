package main

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func jsonStr(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

type testSetup struct {
	root       string
	dataDir    string
	stateDir   string
	configPath string
}

func setupHelperEnv(t *testing.T) *testSetup {
	t.Helper()
	root := t.TempDir()
	dataDir := filepath.Join(root, "User Data")
	stateDir := filepath.Join(root, "state")
	if err := os.MkdirAll(filepath.Join(dataDir, "Default"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataDir, "Local State"), []byte(`{"profile":{"last_used":"Default"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	configPath := filepath.Join(root, "config.json")
	cfg := `{"dataDir":` + jsonStr(dataDir) + `,"stateDir":` + jsonStr(stateDir) + `}`
	if err := os.WriteFile(configPath, []byte(cfg), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("HELIUMYNCER_CONFIG", configPath)
	t.Setenv("HELIUMYNCER_STATE_DIR", "")
	return &testSetup{root: root, dataDir: dataDir, stateDir: stateDir, configPath: configPath}
}

func callHelper(t *testing.T, req map[string]any) map[string]any {
	t.Helper()
	out := handleMessage(mustJSON(req))
	var m map[string]any
	if err := json.Unmarshal(out, &m); err != nil {
		t.Fatalf("response is not JSON: %v: %s", err, out)
	}
	return m
}

func stubSpawn(t *testing.T) *[]string {
	t.Helper()
	var calls []string
	old := spawnWatcherFunc
	spawnWatcherFunc = func(stateDir, dataDir string) error {
		calls = append(calls, stateDir+"|"+dataDir)
		return nil
	}
	t.Cleanup(func() { spawnWatcherFunc = old })
	return &calls
}

func expectOK(t *testing.T, m map[string]any) {
	t.Helper()
	if ok, _ := m["ok"].(bool); !ok {
		t.Fatalf("expected ok=true, got %v", m)
	}
}

func expectErr(t *testing.T, m map[string]any, code string) {
	t.Helper()
	if ok, _ := m["ok"].(bool); ok {
		t.Fatalf("expected ok=false (%s), got %v", code, m)
	}
	if code != "" && m["code"] != code {
		t.Fatalf("expected code %q, got %v", code, m)
	}
}

func TestHandleMessageFramingErrors(t *testing.T) {
	setupHelperEnv(t)

	callRaw := func(raw string) map[string]any {
		out := handleMessage([]byte(raw))
		var resp map[string]any
		if err := json.Unmarshal(out, &resp); err != nil {
			t.Fatalf("not JSON: %s", out)
		}
		return resp
	}
	expectErr(t, callRaw(`{bad json`), "bad_request")
	expectErr(t, callRaw(`[1,2,3]`), "bad_request")
	expectErr(t, callRaw(`{"action":"nope"}`), "bad_request")
	expectErr(t, callRaw(`null`), "bad_request")
	expectOK(t, callRaw(`{"action":"ping","extra":1}`))
}

func TestPingAndConfig(t *testing.T) {
	s := setupHelperEnv(t)
	resp := callHelper(t, map[string]any{"action": "ping"})
	expectOK(t, resp)
	if resp["version"] != "0.2.0" {
		t.Fatalf("version: %v", resp["version"])
	}
	if resp["os"] != runtime.GOOS || resp["arch"] != runtime.GOARCH {
		t.Fatalf("os/arch: %v/%v", resp["os"], resp["arch"])
	}
	if resp["dataDir"] != s.dataDir {
		t.Fatalf("dataDir: %v", resp["dataDir"])
	}
	if resp["profile"] != "Default" {
		t.Fatalf("profile: %v", resp["profile"])
	}
	if resp["browserRunning"] != false {
		t.Fatalf("browserRunning: %v", resp["browserRunning"])
	}
	pending := resp["pending"].(map[string]any)
	if pending["prefs"] != false {
		t.Fatalf("pending.prefs: %v", pending["prefs"])
	}
	exts, ok := pending["extensions"].([]any)
	if !ok || len(exts) != 0 {
		t.Fatalf("pending.extensions: %#v", pending["extensions"])
	}

	// Simulate a running browser via SingletonLock.
	lockPath := filepath.Join(s.dataDir, "SingletonLock")
	if err := os.WriteFile(lockPath, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	resp = callHelper(t, map[string]any{"action": "ping"})
	if resp["browserRunning"] != true {
		t.Fatalf("expected browserRunning true, got %v", resp["browserRunning"])
	}
	_ = os.Remove(lockPath)
}

func TestProfileFromLocalState(t *testing.T) {
	s := setupHelperEnv(t)
	// Custom profile in Local State.
	ls := `{"profile":{"last_used":"Profile 1"}}`
	if err := os.WriteFile(filepath.Join(s.dataDir, "Local State"), []byte(ls), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(s.dataDir, "Profile 1"), 0o755); err != nil {
		t.Fatal(err)
	}
	resp := callHelper(t, map[string]any{"action": "ping"})
	if resp["profile"] != "Profile 1" {
		t.Fatalf("profile: %v", resp["profile"])
	}
	// Traversal attempts in last_used fall back to Default.
	bad := `{"profile":{"last_used":"../evil"}}`
	if err := os.WriteFile(filepath.Join(s.dataDir, "Local State"), []byte(bad), 0o644); err != nil {
		t.Fatal(err)
	}
	resp = callHelper(t, map[string]any{"action": "ping"})
	if resp["profile"] != "Default" {
		t.Fatalf("profile fallback: %v", resp["profile"])
	}
}

func TestPrefsGetDefaultsAndMapping(t *testing.T) {
	s := setupHelperEnv(t)
	prefsPath := filepath.Join(s.dataDir, "Default", "Preferences")

	// Missing Preferences -> defaults.
	resp := callHelper(t, map[string]any{"action": "prefs.get"})
	expectOK(t, resp)
	p := resp["prefs"].(map[string]any)
	if p["homepage"] != "" || p["homepageIsNewTab"] != false || p["showHomeButton"] != nil ||
		p["restoreOnStartup"] != float64(1) || p["downloadDir"] != "" || p["promptForDownload"] != false {
		t.Fatalf("unexpected defaults: %#v", p)
	}
	if urls, ok := p["startupUrls"].([]any); !ok || len(urls) != 0 {
		t.Fatalf("startupUrls default: %#v", p["startupUrls"])
	}

	// Full Preferences mapping.
	full := map[string]any{
		"homepage":               "https://example.com/",
		"homepage_is_newtabpage": false,
		"browser": map[string]any{
			"show_home_button": true,
		},
		"session": map[string]any{
			"restore_on_startup": 4,
			"startup_urls":       []any{"https://a.example/", "https://b.example/"},
		},
		"download": map[string]any{
			"default_directory":   `/home/user/Downloads`,
			"prompt_for_download": true,
		},
		"untouched": map[string]any{"keep": "me"},
	}
	b, _ := json.Marshal(full)
	if err := os.WriteFile(prefsPath, b, 0o600); err != nil {
		t.Fatal(err)
	}
	resp = callHelper(t, map[string]any{"action": "prefs.get"})
	expectOK(t, resp)
	p = resp["prefs"].(map[string]any)
	if p["homepage"] != "https://example.com/" || p["homepageIsNewTab"] != false ||
		p["showHomeButton"] != true || p["restoreOnStartup"] != float64(4) ||
		p["downloadDir"] != `/home/user/Downloads` || p["promptForDownload"] != true {
		t.Fatalf("mapping: %#v", p)
	}
	urls := p["startupUrls"].([]any)
	if len(urls) != 2 || urls[0] != "https://a.example/" || urls[1] != "https://b.example/" {
		t.Fatalf("startupUrls: %#v", urls)
	}

	// show_home_button absent -> null; false -> false (not null).
	delete(full["browser"].(map[string]any), "show_home_button")
	b, _ = json.Marshal(full)
	if err := os.WriteFile(prefsPath, b, 0o600); err != nil {
		t.Fatal(err)
	}
	resp = callHelper(t, map[string]any{"action": "prefs.get"})
	p = resp["prefs"].(map[string]any)
	if p["showHomeButton"] != nil {
		t.Fatalf("expected null showHomeButton, got %#v", p["showHomeButton"])
	}
	full["browser"].(map[string]any)["show_home_button"] = false
	b, _ = json.Marshal(full)
	if err := os.WriteFile(prefsPath, b, 0o600); err != nil {
		t.Fatal(err)
	}
	resp = callHelper(t, map[string]any{"action": "prefs.get"})
	p = resp["prefs"].(map[string]any)
	if p["showHomeButton"] != false {
		t.Fatalf("expected false showHomeButton, got %#v", p["showHomeButton"])
	}
}

func TestStageExportReadWriteAndWatchApply(t *testing.T) {
	s := setupHelperEnv(t)
	spawnCalls := stubSpawn(t)
	extID := strings.Repeat("a", 32)
	otherID := strings.Repeat("b", 32)

	// Seed Preferences and extension settings.
	prefsPath := filepath.Join(s.dataDir, "Default", "Preferences")
	initialPrefs := map[string]any{
		"homepage":               "https://old.example/",
		"homepage_is_newtabpage": true,
		"browser": map[string]any{
			"show_home_button":  true,
			"other_browser_key": 7,
		},
		"session": map[string]any{
			"restore_on_startup": 1,
			"startup_urls":       []any{},
		},
		"download": map[string]any{
			"default_directory":   "/old/downloads",
			"prompt_for_download": false,
		},
		"extensions": map[string]any{"theme": "keep-me"},
	}
	pb, _ := json.Marshal(initialPrefs)
	if err := os.WriteFile(prefsPath, pb, 0o600); err != nil {
		t.Fatal(err)
	}
	extDir := filepath.Join(s.dataDir, "Default", "Local Extension Settings", extID)
	if err := os.MkdirAll(filepath.Join(extDir, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	writeTestFile(t, filepath.Join(extDir, "CURRENT"), "MANIFEST-000001")
	writeTestFile(t, filepath.Join(extDir, "MANIFEST-000001"), "old-manifest")
	writeTestFile(t, filepath.Join(extDir, "LOCK"), "lock")
	writeTestFile(t, filepath.Join(extDir, "nested", "000003.log"), "old-log")

	// Simulate browser running so staged changes stay pending.
	lockPath := filepath.Join(s.dataDir, "SingletonLock")
	writeTestFile(t, lockPath, "x")

	// Stage prefs partially, then merge another partial.
	resp := callHelper(t, map[string]any{"action": "prefs.stage", "prefs": map[string]any{
		"homepage":          "https://new.example/",
		"showHomeButton":    false,
		"restoreOnStartup":  4,
		"startupUrls":       []string{"https://a.example/", "https://b.example/"},
		"downloadDir":       "/new/downloads",
		"promptForDownload": true,
		"homepageIsNewTab":  false,
	}})
	expectOK(t, resp)
	if resp["staged"] != true {
		t.Fatalf("staged: %v", resp)
	}
	resp = callHelper(t, map[string]any{"action": "prefs.stage", "prefs": map[string]any{"homepage": "https://final.example/"}})
	expectOK(t, resp)
	if len(*spawnCalls) != 2 {
		t.Fatalf("expected 2 watcher spawns, got %d", len(*spawnCalls))
	}
	if (*spawnCalls)[0] != s.stateDir+"|"+s.dataDir {
		t.Fatalf("spawn args: %v", (*spawnCalls)[0])
	}
	// Invalid prefs type is rejected.
	expectErr(t, callHelper(t, map[string]any{"action": "prefs.stage", "prefs": map[string]any{"homepage": 5}}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "prefs.stage"}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "prefs.stage", "prefs": nil}), "bad_request")

	// Check pending state.
	resp = callHelper(t, map[string]any{"action": "pending.list"})
	expectOK(t, resp)
	if resp["prefs"] != true {
		t.Fatalf("pending prefs should be true: %v", resp)
	}
	if exts := resp["extensions"].([]any); len(exts) != 0 {
		t.Fatalf("pending extensions should be empty: %v", exts)
	}
	resp = callHelper(t, map[string]any{"action": "ping"})
	pend := resp["pending"].(map[string]any)
	if resp["browserRunning"] != true || pend["prefs"] != true {
		t.Fatalf("ping pending: %v", resp)
	}

	// List extension settings.
	resp = callHelper(t, map[string]any{"action": "extsettings.list"})
	expectOK(t, resp)
	list := resp["extensions"].([]any)
	if len(list) != 1 {
		t.Fatalf("ext list: %#v", list)
	}
	item := list[0].(map[string]any)
	if item["id"] != extID || item["files"] != float64(4) || item["bytes"].(float64) <= 0 || item["mtime"].(float64) <= 0 {
		t.Fatalf("ext info: %#v", item)
	}

	// Export.
	expectErr(t, callHelper(t, map[string]any{"action": "extsettings.export", "id": "bad"}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "extsettings.export", "id": otherID}), "not_found")
	resp = callHelper(t, map[string]any{"action": "extsettings.export", "id": extID})
	expectOK(t, resp)
	if resp["id"] != extID || resp["name"] != extID+".zip" || resp["size"].(float64) <= 0 {
		t.Fatalf("export resp: %#v", resp)
	}
	snapPath := filepath.Join(s.stateDir, "snapshots", extID+".zip")
	zr, err := zip.OpenReader(snapPath)
	if err != nil {
		t.Fatalf("open snapshot zip: %v", err)
	}
	names := map[string]bool{}
	for _, f := range zr.File {
		names[f.Name] = true
	}
	_ = zr.Close()
	if names["LOCK"] || !names["CURRENT"] || !names["MANIFEST-000001"] || !names["nested/000003.log"] {
		t.Fatalf("zip entries: %v", names)
	}

	// file.read from snapshots.
	expectErr(t, callHelper(t, map[string]any{"action": "file.read", "path": "../config.json", "offset": 0, "length": 10}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "file.read", "path": "snapshots/../x.zip", "offset": 0, "length": 10}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "file.read", "path": "pending/prefs.json", "offset": 0, "length": 10}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "file.read", "path": "snapshots/a/b.zip", "offset": 0, "length": 10}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "file.read", "path": `snapshots\a.zip`, "offset": 0, "length": 10}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "file.read", "path": "snapshots/.hidden", "offset": 0, "length": 10}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "file.read", "path": "snapshots/" + extID + ".zip", "offset": 0, "length": maxReadChunk + 1}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "file.read", "path": "snapshots/" + extID + ".zip", "offset": -1, "length": 10}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "file.read", "path": "snapshots/" + otherID + ".zip", "offset": 0, "length": 10}), "not_found")

	snapBytes, err := os.ReadFile(snapPath)
	if err != nil {
		t.Fatal(err)
	}
	resp = callHelper(t, map[string]any{"action": "file.read", "path": "snapshots/" + extID + ".zip", "offset": 0, "length": 10})
	expectOK(t, resp)
	if resp["size"] != float64(len(snapBytes)) || resp["eof"] != false {
		t.Fatalf("read meta: %#v", resp)
	}
	chunk, _ := base64.StdEncoding.DecodeString(resp["base64"].(string))
	if !bytes.Equal(chunk, snapBytes[:10]) {
		t.Fatalf("read chunk mismatch")
	}
	resp = callHelper(t, map[string]any{"action": "file.read", "path": "snapshots/" + extID + ".zip", "offset": int64(len(snapBytes) - 5), "length": 100})
	expectOK(t, resp)
	if resp["eof"] != true {
		t.Fatalf("expected eof true")
	}
	chunk, _ = base64.StdEncoding.DecodeString(resp["base64"].(string))
	if !bytes.Equal(chunk, snapBytes[len(snapBytes)-5:]) {
		t.Fatalf("tail chunk mismatch")
	}
	resp = callHelper(t, map[string]any{"action": "file.read", "path": "snapshots/" + extID + ".zip", "offset": int64(len(snapBytes) + 10), "length": 10})
	expectOK(t, resp)
	if resp["eof"] != true || resp["base64"] != "" {
		t.Fatalf("beyond eof: %#v", resp)
	}

	// file.write to staging: chunked writes, offset write, truncate, path rules.
	relStaging := "staging/" + extID + ".zip"
	expectErr(t, callHelper(t, map[string]any{"action": "file.write", "path": "snapshots/" + extID + ".zip", "offset": 0, "base64": ""}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "file.write", "path": "staging/../x.zip", "offset": 0, "base64": ""}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "file.write", "path": relStaging, "offset": 0, "base64": "!!!notbase64"}), "bad_request")
	expectErr(t, callHelper(t, map[string]any{"action": "file.write", "path": relStaging, "offset": 5, "base64": base64.StdEncoding.EncodeToString([]byte("x"))}), "not_found")

	half := len(snapBytes) / 2
	resp = callHelper(t, map[string]any{"action": "file.write", "path": relStaging, "offset": 0, "base64": base64.StdEncoding.EncodeToString(snapBytes[:half])})
	expectOK(t, resp)
	if resp["size"] != float64(half) {
		t.Fatalf("write size: %v", resp["size"])
	}
	resp = callHelper(t, map[string]any{"action": "file.write", "path": relStaging, "offset": int64(half), "base64": base64.StdEncoding.EncodeToString(snapBytes[half:])})
	expectOK(t, resp)
	if resp["size"] != float64(len(snapBytes)) {
		t.Fatalf("write size 2: %v", resp["size"])
	}
	// Read staging via file.read.
	resp = callHelper(t, map[string]any{"action": "file.read", "path": relStaging, "offset": 0, "length": len(snapBytes)})
	expectOK(t, resp)
	stagedBytes, _ := base64.StdEncoding.DecodeString(resp["base64"].(string))
	if !bytes.Equal(stagedBytes, snapBytes) {
		t.Fatalf("staged bytes differ")
	}
	// Overwrite in place with a short write; size unchanged.
	resp = callHelper(t, map[string]any{"action": "file.write", "path": relStaging, "offset": 1, "base64": base64.StdEncoding.EncodeToString([]byte("ZZ"))})
	expectOK(t, resp)
	if resp["size"] != float64(len(snapBytes)) {
		t.Fatalf("overwrite size: %v", resp["size"])
	}
	// Offset 0 truncates.
	resp = callHelper(t, map[string]any{"action": "file.write", "path": relStaging, "offset": 0, "base64": base64.StdEncoding.EncodeToString(snapBytes)})
	expectOK(t, resp)

	// Stage the extension archive.
	expectErr(t, callHelper(t, map[string]any{"action": "extsettings.stage", "id": otherID}), "not_found")
	expectErr(t, callHelper(t, map[string]any{"action": "extsettings.stage", "id": "BAD"}), "bad_request")
	resp = callHelper(t, map[string]any{"action": "extsettings.stage", "id": extID})
	expectOK(t, resp)
	if resp["staged"] != true {
		t.Fatalf("ext stage: %v", resp)
	}
	if _, err := os.Stat(filepath.Join(s.stateDir, "staging", extID+".zip")); !os.IsNotExist(err) {
		t.Fatalf("staging file should have moved")
	}
	if _, err := os.Stat(filepath.Join(s.stateDir, "pending", "ext-"+extID+".zip")); err != nil {
		t.Fatalf("pending zip missing: %v", err)
	}
	resp = callHelper(t, map[string]any{"action": "pending.list"})
	if resp["prefs"] != true {
		t.Fatalf("pending prefs: %v", resp)
	}
	exts := resp["extensions"].([]any)
	if len(exts) != 1 || exts[0] != extID {
		t.Fatalf("pending extensions: %v", exts)
	}

	// Watcher while browser "running" leaves everything untouched.
	if !browserRunning(s.dataDir) {
		t.Fatalf("expected browserRunning true with SingletonLock")
	}
	if err := os.Remove(lockPath); err != nil {
		t.Fatal(err)
	}
	if browserRunning(s.dataDir) {
		t.Fatalf("expected browserRunning false after removing SingletonLock")
	}

	// Run watcher synchronously: it should apply prefs + extension and exit.
	code := runWatcher([]string{"--state", s.stateDir, "--data", s.dataDir})
	if code != 0 {
		t.Fatalf("watcher exit code %d", code)
	}
	if _, err := os.Stat(filepath.Join(s.stateDir, "pending", "prefs.json")); !os.IsNotExist(err) {
		t.Fatalf("pending prefs not removed")
	}
	if _, err := os.Stat(filepath.Join(s.stateDir, "pending", "ext-"+extID+".zip")); !os.IsNotExist(err) {
		t.Fatalf("pending ext not removed")
	}
	resp = callHelper(t, map[string]any{"action": "pending.list"})
	if resp["prefs"] != false || len(resp["extensions"].([]any)) != 0 {
		t.Fatalf("pending after apply: %v", resp)
	}

	// Verify merged Preferences.
	merged, err := readPrefsFile(prefsPath)
	if err != nil {
		t.Fatal(err)
	}
	if merged["homepage"] != "https://final.example/" || merged["homepage_is_newtabpage"] != false {
		t.Fatalf("merged homepage: %#v", merged)
	}
	if browser := merged["browser"].(map[string]any); browser["show_home_button"] != false || browser["other_browser_key"].(json.Number).String() != "7" {
		t.Fatalf("merged browser: %#v", browser)
	}
	session := merged["session"].(map[string]any)
	if session["restore_on_startup"].(json.Number).String() != "4" {
		t.Fatalf("merged session restore: %#v", session)
	}
	urlsAny := session["startup_urls"].([]any)
	if len(urlsAny) != 2 || urlsAny[0] != "https://a.example/" || urlsAny[1] != "https://b.example/" {
		t.Fatalf("merged startup urls: %#v", urlsAny)
	}
	download := merged["download"].(map[string]any)
	if download["default_directory"] != "/new/downloads" || download["prompt_for_download"] != true {
		t.Fatalf("merged download: %#v", download)
	}
	if ext := merged["extensions"].(map[string]any); ext["theme"] != "keep-me" {
		t.Fatalf("untouched field lost: %#v", ext)
	}
	// prefs.get reflects the applied changes.
	resp = callHelper(t, map[string]any{"action": "prefs.get"})
	expectOK(t, resp)
	p := resp["prefs"].(map[string]any)
	if p["homepage"] != "https://final.example/" || p["showHomeButton"] != false || p["restoreOnStartup"] != float64(4) {
		t.Fatalf("prefs.get after apply: %#v", p)
	}
	if p["startupUrls"].([]any)[1] != "https://b.example/" {
		t.Fatalf("prefs.get urls: %#v", p["startupUrls"])
	}

	// Verify extension settings restored and old data backed up.
	if got := readTestFile(t, filepath.Join(extDir, "CURRENT")); got != "MANIFEST-000001" {
		t.Fatalf("CURRENT restored: %q", got)
	}
	if _, err := os.Stat(filepath.Join(extDir, "LOCK")); !os.IsNotExist(err) {
		t.Fatalf("LOCK should not be restored from snapshot")
	}
	if got := readTestFile(t, filepath.Join(extDir, "nested", "000003.log")); got != "old-log" {
		t.Fatalf("nested restored: %q", got)
	}
	backupRoot := filepath.Join(s.stateDir, "backup")
	backups, err := os.ReadDir(backupRoot)
	if err != nil || len(backups) != 1 {
		t.Fatalf("backup dirs: %v, err=%v", backups, err)
	}
	backupDir := filepath.Join(backupRoot, backups[0].Name())
	if !strings.HasPrefix(backups[0].Name(), extID+"-") {
		t.Fatalf("backup name: %s", backups[0].Name())
	}
	if got := readTestFile(t, filepath.Join(backupDir, "LOCK")); got != "lock" {
		t.Fatalf("backup LOCK: %q", got)
	}
	if got := readTestFile(t, filepath.Join(backupDir, "CURRENT")); got != "MANIFEST-000001" {
		t.Fatalf("backup CURRENT: %q", got)
	}

	// pending.clear removes staged prefs.
	resp = callHelper(t, map[string]any{"action": "prefs.stage", "prefs": map[string]any{"homepage": "https://x.example/"}})
	expectOK(t, resp)
	resp = callHelper(t, map[string]any{"action": "pending.list"})
	if resp["prefs"] != true {
		t.Fatalf("expected pending prefs")
	}
	resp = callHelper(t, map[string]any{"action": "pending.clear"})
	expectOK(t, resp)
	resp = callHelper(t, map[string]any{"action": "pending.list"})
	if resp["prefs"] != false || len(resp["extensions"].([]any)) != 0 {
		t.Fatalf("pending after clear: %v", resp)
	}
	// Clearing again is fine.
	expectOK(t, callHelper(t, map[string]any{"action": "pending.clear"}))
}

func TestWatcherWaitsForBrowserAndShowHomeButtonSkippedWhenNull(t *testing.T) {
	s := setupHelperEnv(t)
	stubSpawn(t)
	prefsPath := filepath.Join(s.dataDir, "Default", "Preferences")
	writeTestFile(t, prefsPath, `{"browser":{"show_home_button":true}}`)
	lockPath := filepath.Join(s.dataDir, "SingletonLock")
	writeTestFile(t, lockPath, "x")

	// Stage prefs with null showHomeButton and a homepage.
	resp := callHelper(t, map[string]any{"action": "prefs.stage", "prefs": map[string]any{
		"showHomeButton": nil,
		"homepage":       "https://wait.example/",
	}})
	expectOK(t, resp)

	done := make(chan int, 1)
	go func() {
		done <- runWatcher([]string{"--state", s.stateDir, "--data", s.dataDir})
	}()
	select {
	case code := <-done:
		t.Fatalf("watcher exited early with %d while browser running", code)
	case <-time.After(400 * time.Millisecond):
	}
	if _, err := os.Stat(filepath.Join(s.stateDir, "pending", "prefs.json")); err != nil {
		t.Fatalf("pending prefs should still exist while browser running: %v", err)
	}
	if m, _ := readPrefsFile(prefsPath); m["homepage"] != nil {
		t.Fatalf("prefs changed while browser running: %#v", m)
	}

	if err := os.Remove(lockPath); err != nil {
		t.Fatal(err)
	}
	select {
	case code := <-done:
		if code != 0 {
			t.Fatalf("watcher exit code %d", code)
		}
	case <-time.After(5 * time.Second):
		t.Fatalf("watcher did not finish after browser exit")
	}
	m, err := readPrefsFile(prefsPath)
	if err != nil {
		t.Fatal(err)
	}
	if m["homepage"] != "https://wait.example/" {
		t.Fatalf("homepage not applied: %#v", m)
	}
	browser := m["browser"].(map[string]any)
	if browser["show_home_button"] != true {
		t.Fatalf("show_home_button should be preserved when patch is null: %#v", browser)
	}
}

func TestZipSlipGuardAndEmptyZip(t *testing.T) {
	const id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	// safeZipName table.
	cases := map[string]bool{
		"CURRENT":           true,
		"nested/000003.log": true,
		"../evil.txt":       false,
		"a/../../evil.txt":  false,
		"/abs.txt":          false,
		`..\evil.txt`:       false,
		`C:\evil.txt`:       false,
		"":                  false,
		".":                 false,
		"..":                false,
	}
	for name, wantOK := range cases {
		_, err := safeZipName(name)
		if (err == nil) != wantOK {
			t.Fatalf("safeZipName(%q) err=%v, wantOK=%v", name, err, wantOK)
		}
	}

	// Craft zip with traversal entry and safe entry.
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range map[string]string{
		"../evil.txt":      "evil",
		"good.txt":         "good",
		"nested/file.txt":  "nested",
		"..\\win-evil.txt": "evil2",
	} {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	zipPath := filepath.Join(root, "evil.zip")
	if err := os.WriteFile(zipPath, buf.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(root, "a", "b", "dest")
	if err := os.MkdirAll(dest, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := extractZip(zipPath, dest); err != nil {
		t.Fatalf("extractZip: %v", err)
	}
	if got := readTestFile(t, filepath.Join(dest, "good.txt")); got != "good" {
		t.Fatalf("good.txt: %q", got)
	}
	if got := readTestFile(t, filepath.Join(dest, "nested", "file.txt")); got != "nested" {
		t.Fatalf("nested: %q", got)
	}
	for _, escaped := range []string{
		filepath.Join(root, "a", "b", "evil.txt"),
		filepath.Join(root, "a", "evil.txt"),
		filepath.Join(dest, "..", "..", "evil.txt"),
		filepath.Join(root, "a", "b", "win-evil.txt"),
	} {
		if _, err := os.Stat(escaped); err == nil {
			t.Fatalf("zip slip wrote %s", escaped)
		}
	}

	// Empty zip creates an empty target directory and removes pending zip.
	stateDir := filepath.Join(root, "state")
	pendingDir := filepath.Join(stateDir, "pending")
	if err := os.MkdirAll(pendingDir, 0o700); err != nil {
		t.Fatal(err)
	}
	var emptyBuf bytes.Buffer
	ezw := zip.NewWriter(&emptyBuf)
	if err := ezw.Close(); err != nil {
		t.Fatal(err)
	}
	pendingZip := filepath.Join(pendingDir, "ext-"+id+".zip")
	if err := os.WriteFile(pendingZip, emptyBuf.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	profileDir := filepath.Join(root, "User Data", "Default")
	if err := applyPendingExtension(stateDir, profileDir, id, pendingZip); err != nil {
		t.Fatalf("applyPendingExtension empty: %v", err)
	}
	target := filepath.Join(profileDir, "Local Extension Settings", id)
	entries, err := os.ReadDir(target)
	if err != nil {
		t.Fatalf("target dir missing: %v", err)
	}
	if len(entries) != 0 {
		t.Fatalf("expected empty dir, got %v", entries)
	}
	if _, err := os.Stat(pendingZip); !os.IsNotExist(err) {
		t.Fatalf("pending zip should be removed")
	}
}

func TestWatcherLockPreventsConcurrentApply(t *testing.T) {
	root := t.TempDir()
	release, ok := acquireWatcherLock(root)
	if !ok {
		t.Fatalf("first lock should succeed")
	}
	_, ok2 := acquireWatcherLock(root)
	if ok2 {
		t.Fatalf("second lock should fail while held")
	}
	release()
	release2, ok3 := acquireWatcherLock(root)
	if !ok3 {
		t.Fatalf("lock should be acquirable after release")
	}
	release2()
}

func writeTestFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func readTestFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	return string(b)
}
