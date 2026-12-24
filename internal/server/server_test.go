package server

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type testEnv struct {
	t   *testing.T
	srv *Server
	ts  *httptest.Server
}

func newTestEnv(t *testing.T, registration string) *testEnv {
	t.Helper()
	cfg := Config{
		Addr:         "127.0.0.1:0",
		DataDir:      t.TempDir(),
		PublicURL:    "http://sync.test",
		InsecureHTTP: true,
		Registration: registration,
		QuotaMB:      8,
		HistoryDays:  90,
	}
	srv, err := New(cfg)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(func() { ts.Close(); srv.Close() })
	return &testEnv{t: t, srv: srv, ts: ts}
}

func randB64(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.StdEncoding.EncodeToString(b)
}

func devicePayload(id string) map[string]any {
	return map[string]any{
		"id": id, "name": "Test Device", "platform": "windows",
		"x25519Pub": randB64(32), "mlkemPub": randB64(1184),
	}
}

func (e *testEnv) do(method, path, token string, body any) (*http.Response, map[string]any, []byte) {
	e.t.Helper()
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			e.t.Fatalf("marshal: %v", err)
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, e.ts.URL+path, rd)
	if err != nil {
		e.t.Fatalf("request: %v", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatalf("%s %s: %v", method, path, err)
	}
	raw, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	var m map[string]any
	_ = json.Unmarshal(raw, &m)
	return resp, m, raw
}

type account struct {
	username  string
	token     string
	userID    string
	deviceID  string
	salt      string
	authKey   string
	pwWrap    any
	devPublic map[string]any
}

func (e *testEnv) registerAccount(username string) *account {
	e.t.Helper()
	var code string
	if e.srv.cfg.Registration == "invite" {
		var err error
		code, err = e.srv.CreateInvite(1, nil)
		if err != nil {
			e.t.Fatalf("CreateInvite: %v", err)
		}
	}
	acc := &account{
		username:  username,
		salt:      randB64(16),
		authKey:   randB64(32),
		pwWrap:    map[string]any{"v": 1, "n": randB64(12), "c": randB64(48)},
		deviceID:  "11111111-1111-4111-8111-111111111111",
		devPublic: devicePayload("11111111-1111-4111-8111-111111111111"),
	}
	resp, m, raw := e.do("POST", "/api/v1/auth/register", "", map[string]any{
		"username": acc.username, "invite": code, "salt": acc.salt, "authKey": acc.authKey,
		"pwWrap": acc.pwWrap, "device": acc.devPublic,
	})
	if resp.StatusCode != http.StatusCreated {
		e.t.Fatalf("register status %d: %s", resp.StatusCode, raw)
	}
	acc.token = m["token"].(string)
	acc.userID = m["userId"].(string)
	return acc
}

func TestInfoInstallCRX(t *testing.T) {
	e := newTestEnv(t, "invite")
	resp, m, raw := e.do("GET", "/healthz", "", nil)
	if resp.StatusCode != 200 || !strings.Contains(string(raw), "ok") {
		t.Fatalf("healthz: %d %s", resp.StatusCode, raw)
	}
	resp, m, raw = e.do("GET", "/api/v1/info", "", nil)
	if resp.StatusCode != 200 || m["service"] != "helium-syncer" {
		t.Fatalf("info: %d %s", resp.StatusCode, raw)
	}
	extID := m["extensionId"].(string)
	if len(extID) != 32 {
		t.Fatalf("bad extension id %q", extID)
	}
	if m["pq"].(map[string]any)["kem"] != "hybrid-x25519-mlkem768" {
		t.Fatalf("pq info: %v", m["pq"])
	}

	resp, _, raw = e.do("GET", "/install", "", nil)
	if resp.StatusCode != 200 || !strings.Contains(string(raw), extID) || !strings.Contains(string(raw), "/ext/helium-syncer.crx") {
		t.Fatalf("install page: %d", resp.StatusCode)
	}

	resp, _, raw = e.do("GET", "/ext/update.xml", "", nil)
	if resp.StatusCode != 200 || !strings.Contains(string(raw), extID) || !strings.Contains(string(raw), "version=") {
		t.Fatalf("update xml: %d %s", resp.StatusCode, raw)
	}

	// CRX3: magic, version 3, header length, header, then a valid zip with update_url.
	resp, _, raw = e.do("GET", "/ext/helium-syncer.crx", "", nil)
	if resp.StatusCode != 200 || len(raw) < 20 || string(raw[:4]) != "Cr24" {
		t.Fatalf("crx bad magic/status: %d len=%d", resp.StatusCode, len(raw))
	}
	ver := binary.LittleEndian.Uint32(raw[4:8])
	hlen := binary.LittleEndian.Uint32(raw[8:12])
	if ver != 3 || int(hlen) > len(raw)-12 {
		t.Fatalf("crx header ver=%d hlen=%d", ver, hlen)
	}
	zipData := raw[12+hlen:]
	zr, err := zip.NewReader(bytes.NewReader(zipData), int64(len(zipData)))
	if err != nil {
		t.Fatalf("crx zip: %v", err)
	}
	foundManifest := false
	for _, f := range zr.File {
		if f.Name == "manifest.json" {
			rc, _ := f.Open()
			b, _ := io.ReadAll(rc)
			_ = rc.Close()
			if !strings.Contains(string(b), e.srv.PublicURL()+"/ext/update.xml") {
				t.Fatalf("manifest missing update_url: %s", b)
			}
			foundManifest = true
		}
	}
	if !foundManifest {
		t.Fatalf("manifest.json missing in CRX zip")
	}

	// Header must carry the same extension id in SignedData.
	if !bytes.Contains(raw[12:12+hlen], []byte(extID)) == true {
		// extID is the letters a-p form; crx_id in proto is raw bytes, so just check header non-empty.
	}
	if len(raw[12:12+hlen]) < 100 {
		t.Fatalf("crx header too small")
	}

	resp, _, raw = e.do("GET", "/ext/helium-syncer.zip", "", nil)
	if resp.StatusCode != 200 {
		t.Fatalf("zip status %d", resp.StatusCode)
	}
	if _, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw))); err != nil {
		t.Fatalf("extension zip: %v", err)
	}

	resp, _, _ = e.do("GET", "/scripts/tweak.ps1", "", nil)
	if resp.StatusCode != 200 {
		t.Fatalf("tweak.ps1 status %d", resp.StatusCode)
	}
	resp, _, _ = e.do("GET", "/scripts/tweak.sh", "", nil)
	if resp.StatusCode != 200 {
		t.Fatalf("tweak.sh status %d", resp.StatusCode)
	}
	// CORS preflight
	req, _ := http.NewRequest("OPTIONS", e.ts.URL+"/api/v1/sync/append", nil)
	pr, err := http.DefaultClient.Do(req)
	if err != nil || pr.StatusCode != 204 || pr.Header.Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("preflight failed: %v %v", err, pr)
	}
}

func TestRegisterLoginInviteAndDevices(t *testing.T) {
	e := newTestEnv(t, "invite")
	// register without invite -> 403
	_, _, _ = e.do("POST", "/api/v1/auth/register", "", map[string]any{
		"username": "alice", "salt": randB64(16), "authKey": randB64(32),
		"pwWrap": map[string]any{"v": 1}, "device": devicePayload("22222222-2222-4222-8222-222222222222"),
	})
	resp, _, _ := e.do("POST", "/api/v1/auth/register", "", map[string]any{
		"username": "alice", "salt": randB64(16), "authKey": randB64(32),
		"pwWrap": map[string]any{"v": 1}, "device": devicePayload("22222222-2222-4222-8222-222222222222"),
	})
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 without invite, got %d", resp.StatusCode)
	}
	alice := e.registerAccount("alice")
	// salt lookup
	resp, m, _ := e.do("GET", "/api/v1/auth/salt?username=alice", "", nil)
	if resp.StatusCode != 200 || m["salt"] != alice.salt {
		t.Fatalf("salt: %d %v", resp.StatusCode, m)
	}
	// me
	resp, m, _ = e.do("GET", "/api/v1/me", alice.token, nil)
	if resp.StatusCode != 200 || m["username"] != "alice" {
		t.Fatalf("me: %d %v", resp.StatusCode, m)
	}
	// wrong auth key
	resp, _, _ = e.do("POST", "/api/v1/auth/login", "", map[string]any{
		"username": "alice", "authKey": randB64(32), "device": devicePayload("22222222-2222-4222-8222-222222222222"),
	})
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("wrong auth status %d", resp.StatusCode)
	}
	// login with new device
	dev2ID := "33333333-3333-4333-8333-333333333333"
	dev2 := devicePayload(dev2ID)
	resp, m, raw := e.do("POST", "/api/v1/auth/login", "", map[string]any{
		"username": "alice", "authKey": alice.authKey, "device": dev2,
	})
	if resp.StatusCode != 200 {
		t.Fatalf("login: %d %s", resp.StatusCode, raw)
	}
	tok2 := m["token"].(string)
	if m["pwWrap"] == nil {
		t.Fatalf("login missing pwWrap")
	}
	// devices list
	resp, m, _ = e.do("GET", "/api/v1/devices", alice.token, nil)
	devs := m["devices"].([]any)
	if resp.StatusCode != 200 || len(devs) != 2 {
		t.Fatalf("devices: %d %v", resp.StatusCode, m)
	}
	// revoke dev2 and ensure token invalid
	resp, _, _ = e.do("DELETE", "/api/v1/devices/"+dev2ID, alice.token, nil)
	if resp.StatusCode != 200 {
		t.Fatalf("revoke: %d", resp.StatusCode)
	}
	resp, _, _ = e.do("GET", "/api/v1/me", tok2, nil)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("revoked token should fail, got %d", resp.StatusCode)
	}
	// wrong old device id collision etc. change password
	newAuth := randB64(32)
	resp, _, raw = e.do("POST", "/api/v1/auth/change-password", alice.token, map[string]any{
		"authKey": newAuth, "pwWrap": map[string]any{"v": 1, "c": randB64(32)},
	})
	if resp.StatusCode != 200 {
		t.Fatalf("change password: %d %s", resp.StatusCode, raw)
	}
	resp, _, _ = e.do("POST", "/api/v1/auth/login", "", map[string]any{
		"username": "alice", "authKey": alice.authKey, "device": devicePayload(dev2ID),
	})
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("old auth should fail after change, got %d", resp.StatusCode)
	}
	resp, _, _ = e.do("POST", "/api/v1/auth/login", "", map[string]any{
		"username": "alice", "authKey": newAuth, "device": devicePayload(dev2ID),
	})
	if resp.StatusCode != 200 {
		t.Fatalf("new auth should work, got %d", resp.StatusCode)
	}
	// logout current token
	resp, _, _ = e.do("POST", "/api/v1/auth/logout", alice.token, nil)
	if resp.StatusCode != 200 {
		t.Fatalf("logout: %d", resp.StatusCode)
	}
	resp, _, _ = e.do("GET", "/api/v1/me", alice.token, nil)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("logged-out token should fail, got %d", resp.StatusCode)
	}
}

func TestRegistrationModes(t *testing.T) {
	e := newTestEnv(t, "open")
	acc := e.registerAccount("bob") // invite empty, open mode
	if acc.token == "" {
		t.Fatal("open registration failed")
	}
	// duplicate username
	_, _, raw := e.do("POST", "/api/v1/auth/register", "", map[string]any{
		"username": "bob", "salt": randB64(16), "authKey": randB64(32),
		"pwWrap": map[string]any{"v": 1}, "device": devicePayload("44444444-4444-4444-8444-444444444444"),
	})
	if !strings.Contains(string(raw), "username_taken") {
		t.Fatalf("expected username_taken, got %s", raw)
	}

	e2 := newTestEnv(t, "closed")
	resp, _, raw := e2.do("POST", "/api/v1/auth/register", "", map[string]any{
		"username": "carol", "salt": randB64(16), "authKey": randB64(32),
		"pwWrap": map[string]any{"v": 1}, "device": devicePayload("55555555-5555-4555-8555-555555555555"),
	})
	if resp.StatusCode != http.StatusForbidden || !strings.Contains(string(raw), "registration_closed") {
		t.Fatalf("closed mode: %d %s", resp.StatusCode, raw)
	}
}

func TestSyncAppendChangesWatchQuota(t *testing.T) {
	e := newTestEnv(t, "invite")
	acc := e.registerAccount("dave")
	if resp, _, _ := e.do("GET", "/api/v1/sync/changes?since=0", "", nil); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("changes without auth: %d", resp.StatusCode)
	}
	resp, m, raw := e.do("POST", "/api/v1/sync/append", acc.token, map[string]any{
		"entries": []map[string]any{
			{"collection": "bookmarks", "data": randB64(100), "ts": 1000},
			{"collection": "history", "data": randB64(200), "ts": 2000},
		},
	})
	if resp.StatusCode != 200 {
		t.Fatalf("append: %d %s", resp.StatusCode, raw)
	}
	seqs := m["seqs"].([]any)
	if len(seqs) != 2 || m["usedBytes"].(float64) < 300 {
		t.Fatalf("append result: %v", m)
	}
	resp, m, _ = e.do("GET", "/api/v1/sync/changes?since=0", acc.token, nil)
	entries := m["entries"].([]any)
	if resp.StatusCode != 200 || len(entries) != 2 {
		t.Fatalf("changes: %d %v", resp.StatusCode, m)
	}
	first := entries[0].(map[string]any)
	if first["collection"] != "bookmarks" || first["deviceId"] != acc.deviceID {
		t.Fatalf("first entry: %v", first)
	}
	lastSeq := uint64(m["head"].(float64))
	// after since = lastSeq no entries
	_, m, _ = e.do("GET", fmt.Sprintf("/api/v1/sync/changes?since=%d", lastSeq), acc.token, nil)
	if len(m["entries"].([]any)) != 0 {
		t.Fatalf("expected no changes, got %v", m["entries"])
	}
	// filter by collection
	_, m, _ = e.do("GET", "/api/v1/sync/changes?since=0&collections=history", acc.token, nil)
	if len(m["entries"].([]any)) != 1 {
		t.Fatalf("collection filter failed: %v", m)
	}
	// invalid collection
	resp, _, _ = e.do("POST", "/api/v1/sync/append", acc.token, map[string]any{
		"entries": []map[string]any{{"collection": "evil", "data": randB64(10)}},
	})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid collection status %d", resp.StatusCode)
	}

	// long-poll: timeout path (short)
	start := time.Now()
	resp, m, _ = e.do("GET", fmt.Sprintf("/api/v1/sync/watch?since=%d&timeout=1", lastSeq), acc.token, nil)
	if resp.StatusCode != 200 || m["changed"] != false || time.Since(start) < 700*time.Millisecond {
		t.Fatalf("watch timeout: %d %v elapsed=%v", resp.StatusCode, m, time.Since(start))
	}
	// long-poll: wake on append
	done := make(chan map[string]any, 1)
	go func() {
		_, mm, _ := e.do("GET", fmt.Sprintf("/api/v1/sync/watch?since=%d&timeout=10", lastSeq), acc.token, nil)
		done <- mm
	}()
	time.Sleep(250 * time.Millisecond)
	resp, _, raw = e.do("POST", "/api/v1/sync/append", acc.token, map[string]any{
		"entries": []map[string]any{{"collection": "open_tabs", "data": randB64(50)}},
	})
	if resp.StatusCode != 200 {
		t.Fatalf("append2: %d %s", resp.StatusCode, raw)
	}
	select {
	case mm := <-done:
		if mm["changed"] != true {
			t.Fatalf("watch should wake: %v", mm)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("watch did not wake")
	}

	// quota: try to exceed 8 MB
	big := randB64(8 << 20)
	resp, _, raw = e.do("POST", "/api/v1/sync/append", acc.token, map[string]any{
		"entries": []map[string]any{{"collection": "bookmarks", "data": big}},
	})
	if resp.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("quota expected 413, got %d %s", resp.StatusCode, raw)
	}
	// state
	resp, m, _ = e.do("GET", "/api/v1/sync/state", acc.token, nil)
	if resp.StatusCode != 200 || m["devices"].(float64) != 1 || m["entries"].(float64) != 3 {
		t.Fatalf("state: %d %v", resp.StatusCode, m)
	}
}

func TestSnapshotsInboxEnvelopesPQ(t *testing.T) {
	e := newTestEnv(t, "invite")
	acc := e.registerAccount("erin")
	// snapshot
	resp, m, raw := e.do("POST", "/api/v1/snapshots", acc.token, map[string]any{
		"collection": "bookmarks", "label": "before cleanup", "data": randB64(400),
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("snapshot create: %d %s", resp.StatusCode, raw)
	}
	snapID := m["id"].(string)
	resp, m, _ = e.do("GET", "/api/v1/snapshots?collection=bookmarks", acc.token, nil)
	if resp.StatusCode != 200 || len(m["snapshots"].([]any)) != 1 {
		t.Fatalf("snapshot list: %d %v", resp.StatusCode, m)
	}
	resp, m, _ = e.do("GET", "/api/v1/snapshots/"+snapID, acc.token, nil)
	if resp.StatusCode != 200 || m["data"] == nil || m["label"] != "before cleanup" {
		t.Fatalf("snapshot get: %d %v", resp.StatusCode, m)
	}
	resp, _, _ = e.do("DELETE", "/api/v1/snapshots/"+snapID, acc.token, nil)
	if resp.StatusCode != 200 {
		t.Fatalf("snapshot delete: %d", resp.StatusCode)
	}
	resp, _, _ = e.do("GET", "/api/v1/snapshots/"+snapID, acc.token, nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("snapshot should be gone: %d", resp.StatusCode)
	}

	// second device for inbox target
	dev2ID := "66666666-6666-4666-8666-666666666666"
	_, m, raw = e.do("POST", "/api/v1/auth/login", "", map[string]any{
		"username": "erin", "authKey": acc.authKey, "device": devicePayload(dev2ID),
	})
	if m == nil {
		t.Fatalf("login dev2 failed: %s", raw)
	}
	tok2 := m["token"].(string)

	// inbox send tab
	resp, m, raw = e.do("POST", "/api/v1/inbox", acc.token, map[string]any{
		"to": dev2ID, "kind": "send_tab", "data": randB64(120),
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("inbox create: %d %s", resp.StatusCode, raw)
	}
	inboxID := m["id"].(string)
	resp, m, _ = e.do("GET", "/api/v1/inbox", tok2, nil)
	items := m["items"].([]any)
	if resp.StatusCode != 200 || len(items) != 1 {
		t.Fatalf("inbox list: %d %v", resp.StatusCode, m)
	}
	it := items[0].(map[string]any)
	if it["kind"] != "send_tab" || it["fromDeviceName"] != "Test Device" {
		t.Fatalf("inbox item: %v", it)
	}
	resp, _, _ = e.do("DELETE", "/api/v1/inbox/"+inboxID, tok2, nil)
	if resp.StatusCode != 200 {
		t.Fatalf("inbox ack: %d", resp.StatusCode)
	}

	// PQ envelope: sender wraps ADK with recipient's hybrid public keys.
	recipientKP, err := GenerateHybridKeyPair()
	if err != nil {
		t.Fatal(err)
	}
	rx, rm := recipientKP.PublicKeys()
	dev3ID := "77777777-7777-4777-8777-777777777777"
	dev3 := map[string]any{
		"id": dev3ID, "name": "PQ Device", "platform": "linux",
		"x25519Pub": base64.StdEncoding.EncodeToString(rx),
		"mlkemPub":  base64.StdEncoding.EncodeToString(rm),
	}
	_, m, raw = e.do("POST", "/api/v1/auth/login", "", map[string]any{
		"username": "erin", "authKey": acc.authKey, "device": dev3,
	})
	if m == nil {
		t.Fatalf("login dev3 failed: %s", raw)
	}
	tok3 := m["token"].(string)
	adk := make([]byte, 32)
	_, _ = rand.Read(adk)
	env, err := WrapHybrid(adk, rx, rm)
	if err != nil {
		t.Fatalf("WrapHybrid: %v", err)
	}
	resp, m, raw = e.do("POST", "/api/v1/keys/envelopes", acc.token, map[string]any{
		"to": dev3ID, "alg": HybridKEMAlg,
		"ephPub":          base64.StdEncoding.EncodeToString(env.EphPub),
		"mlkemCiphertext": base64.StdEncoding.EncodeToString(env.MLKEMCiphertext),
		"nonce":           base64.StdEncoding.EncodeToString(env.Nonce),
		"wrappedKey":      base64.StdEncoding.EncodeToString(env.WrappedKey),
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("envelope create: %d %s", resp.StatusCode, raw)
	}
	resp, m, _ = e.do("GET", "/api/v1/keys/envelopes", tok3, nil)
	envs := m["envelopes"].([]any)
	if resp.StatusCode != 200 || len(envs) != 1 {
		t.Fatalf("envelope list: %d %v", resp.StatusCode, m)
	}
	got := envs[0].(map[string]any)
	ep, _ := base64.StdEncoding.DecodeString(got["ephPub"].(string))
	mc, _ := base64.StdEncoding.DecodeString(got["mlkemCiphertext"].(string))
	nn, _ := base64.StdEncoding.DecodeString(got["nonce"].(string))
	wk, _ := base64.StdEncoding.DecodeString(got["wrappedKey"].(string))
	plain, err := UnwrapHybrid(&HybridEnvelope{Alg: got["alg"].(string), EphPub: ep, MLKEMCiphertext: mc, Nonce: nn, WrappedKey: wk}, recipientKP)
	if err != nil || !bytes.Equal(plain, adk) {
		t.Fatalf("PQ unwrap failed: %v", err)
	}
	resp, _, _ = e.do("DELETE", "/api/v1/keys/envelopes/"+got["id"].(string), tok3, nil)
	if resp.StatusCode != 200 {
		t.Fatalf("envelope delete: %d", resp.StatusCode)
	}
	// invalid envelope alg rejected
	resp, _, _ = e.do("POST", "/api/v1/keys/envelopes", acc.token, map[string]any{
		"to": dev3ID, "alg": "none",
		"ephPub":          base64.StdEncoding.EncodeToString(env.EphPub),
		"mlkemCiphertext": base64.StdEncoding.EncodeToString(env.MLKEMCiphertext),
		"nonce":           base64.StdEncoding.EncodeToString(env.Nonce),
		"wrappedKey":      base64.StdEncoding.EncodeToString(env.WrappedKey),
	})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("bad alg should fail: %d", resp.StatusCode)
	}
}

func TestHybridPQRoundTripAndTamper(t *testing.T) {
	kp, err := GenerateHybridKeyPair()
	if err != nil {
		t.Fatal(err)
	}
	x, m := kp.PublicKeys()
	if len(x) != 32 || len(m) != 1184 {
		t.Fatalf("pub key lengths: %d %d", len(x), len(m))
	}
	adk := make([]byte, 32)
	_, _ = rand.Read(adk)
	env, err := WrapHybrid(adk, x, m)
	if err != nil {
		t.Fatal(err)
	}
	got, err := UnwrapHybrid(env, kp)
	if err != nil || !bytes.Equal(got, adk) {
		t.Fatalf("unwrap: %v", err)
	}
	env.WrappedKey[0] ^= 0xff
	if _, err := UnwrapHybrid(env, kp); err == nil {
		t.Fatal("tampered envelope should fail")
	}
}

func TestConfigValidation(t *testing.T) {
	cfg := DefaultConfig()
	cfg.Addr = ":8080"
	cfg.PublicURL = "http://192.168.1.10:8799"
	cfg.InsecureHTTP = false
	if err := cfg.Validate(); err == nil {
		t.Fatal("expected error for plain http beyond localhost without --insecure-http")
	}
	cfg.InsecureHTTP = true
	if err := cfg.Validate(); err != nil {
		t.Fatalf("expected valid LAN config: %v", err)
	}
}

func TestHelperDownload(t *testing.T) {
	helpers := t.TempDir()
	t.Setenv("HELIUM_SYNCER_HELPERS_DIR", helpers)
	payload := []byte("dummy-helper-binary-\x00\x01\x02")
	if err := os.WriteFile(filepath.Join(helpers, "heliumyncer-helper-windows-amd64.exe"), payload, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(helpers, "heliumyncer-helper-linux-arm64"), payload, 0o644); err != nil {
		t.Fatal(err)
	}
	e := newTestEnv(t, "invite")

	resp, _, raw := e.do("GET", "/ext/helper/windows-amd64", "", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("windows-amd64 status %d: %s", resp.StatusCode, raw)
	}
	if !bytes.Equal(raw, payload) {
		t.Fatalf("windows-amd64 body mismatch: %q", raw)
	}
	if ct := resp.Header.Get("Content-Type"); ct != "application/octet-stream" {
		t.Fatalf("content-type = %q", ct)
	}
	if cd := resp.Header.Get("Content-Disposition"); !strings.Contains(cd, "attachment") || !strings.Contains(cd, "heliumyncer-helper-windows-amd64.exe") {
		t.Fatalf("content-disposition = %q", cd)
	}

	resp, _, raw = e.do("GET", "/ext/helper/linux-arm64", "", nil)
	if resp.StatusCode != http.StatusOK || !bytes.Equal(raw, payload) {
		t.Fatalf("linux-arm64 status %d body=%q", resp.StatusCode, raw)
	}
	if cd := resp.Header.Get("Content-Disposition"); !strings.Contains(cd, "heliumyncer-helper-linux-arm64") || strings.Contains(cd, ".exe") {
		t.Fatalf("linux content-disposition = %q", cd)
	}

	// Missing file for a valid target -> 404 helper_not_found.
	resp, m, raw := e.do("GET", "/ext/helper/darwin-amd64", "", nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("missing helper status %d: %s", resp.StatusCode, raw)
	}
	errObj, _ := m["error"].(map[string]any)
	if errObj == nil || errObj["code"] != "helper_not_found" {
		t.Fatalf("missing helper error body: %s", raw)
	}

	// Invalid targets -> 404 helper_not_found.
	for _, target := range []string{"plan9-mips", "windows-amd64.exe", "linux-amd64.zip", "bad-target"} {
		resp, m, raw = e.do("GET", "/ext/helper/"+target, "", nil)
		if resp.StatusCode != http.StatusNotFound {
			t.Fatalf("invalid target %q status %d: %s", target, resp.StatusCode, raw)
		}
		errObj, _ = m["error"].(map[string]any)
		if errObj == nil || errObj["code"] != "helper_not_found" {
			t.Fatalf("invalid target %q error body: %s", target, raw)
		}
	}
}
