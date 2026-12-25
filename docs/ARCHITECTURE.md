# Architecture & security

## Overview

```
┌──────────────────────────── Device (Helium + Heliumyncer extension) ─────────────────────────────┐
│  Browser events: bookmarks · history · tabs · tabGroups · windows · management · readingList      │
│        │                                                                                          │
│        ▼                                                                                          │
│  Service Worker (background.js → lib/engine.js)                                                   │
│   • debounced dirty queue per collection (markDirty)                                              │
│   • 1-minute chrome.alarms fallback + long-poll watch loop (20 s, backoff 1.5 → 15 s)             │
│   • lib/crypto.js: PBKDF2-SHA256(600k) → authKey + pwKey; ADK → HKDF → AES-256-GCM               │
│   • lib/collections.js: payload build / apply / merge per collection; auto snapshots              │
│   • lib/bookmarks.js · tabs.js · extensions.js · util.js · store.js · api.js · native.js          │
│   • i18n (English / Turkish) in lib/i18n.js; options.html dashboard + popup.html                  │
│        │                                                                                          │
│        ├── chrome.runtime.sendNativeMessage('com.heliumyncer.helper', …)                          │
│        │        └── heliumyncer-helper (native messaging host)                                     │
│        │              • reads/stages Helium profile Preferences                                    │
│        │              • exports/restores Local Extension Settings/<id> zips                        │
│        │              • detached watcher applies staged changes after Helium exits                 │
│        │                                                                                          │
└────────┼──────────────────────────────────────────────────────────────────────────────────────────┘
         │ HTTPS (or trusted LAN/Tailscale HTTP)
         ▼
┌──────────────────────────── Heliumyncer server (Go + GORM/SQLite, Docker) ────────────────────────┐
│  /api/v1/auth/*       invite-only register, salt, login, logout, change-password, me, devices, PQ  │
│  /api/v1/sync/*       append (opaque entries) · changes (seq cursor) · watch (long-poll) · state    │
│  /api/v1/snapshots    encrypted versions (create/list/get/delete)                                  │
│  /api/v1/inbox        encrypted per-device messages (send_tab)                                    │
│  /api/v1/keys/*       hybrid PQ envelopes (X25519 + ML-KEM-768)                                    │
│  /ext/*               CRX3 (RSA), ZIP, update.xml, /ext/helper/<os>-<arch>                         │
│  /scripts/tweak.*     Helium flag + install page opener + native helper installer                  │
│  /install             bilingual EN/TR install page                                                 │
│  SQLite (GORM): users, invites, tokens, devices, entries, snapshots, inbox_items, envelopes       │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```

## Sync engine

- **Local event listeners** (`background.js`) mark collections dirty with debounce: bookmarks 1.6 s (`onCreated/onRemoved/onChanged/onMoved/onChildrenReordered`), history 1.5 s (`onVisited` → pending queue + local archive capped at 80,000 entries), open tabs/tab groups 2.5 s, live tabs 350 ms, sessions 4 s (tab/window/tab-group events; mirror windows excluded), extensions 1.8 s (`management` events), reading list 1.6 s.
- **Fallback alarm:** a 1-minute `chrome.alarms` alarm (`hs-sync`) re-ensures the alarm, checks settings changes, restarts the watch loop and runs a sync.
- **Watch loop:** `GET /api/v1/sync/watch?since=<lastSeq>&timeout=20` long-poll; on wake-up triggers a sync. Errors back off 1.5 s → 15 s. Stopped while paused/disconnected.
- **Sync pass (`syncNow`):** on first run pulls remote entries, bootstraps local collections, flushes dirty collections (building + encrypting payloads, pushing to `/sync/append`), pulls changes in pages of 500 (up to 500 passes), processes inbox (`send_tab` → open tab + notification + ack) and PQ envelopes (unwrap, compare ADK, mark paired, ack), flushes dirty again, stores `lastSyncAt`/`lastError`, updates the action badge.
- **Dirty collection rules:** collections disabled in preferences are not pushed/applied. `live_tabs` pushes are skipped when the stable payload equals `hs.liveLast`; `extension_settings` pushes are done directly on upload. Bookmarks: pending local changes + remote change → union merge; otherwise remote tree applied directly.
- **Settings:** `chrome.privacy` settings are hashed together with prefs; changes mark `settings` dirty. Remote `settings` applies `chrome.privacy`, merges prefs, and stages `profilePrefs` via the helper when present (deduplicated against `hs.settings.profilePrefsLastRemote`).
- **Auto snapshots:** for `bookmarks`, `settings`, `reading_list`, `sessions`, when the payload hash changed and ≥10 minutes passed since the last auto snapshot; the client keeps the newest 30 snapshots per collection (manual saves prune to 30 too).
- **Errors:** decrypt/apply errors and envelope errors are stored in `chrome.storage.local` (`hs.lastDecryptError`, `hs.lastEnvelopeError`, `hs.lastApplyError`) and surfaced in the UI; sync continues.

## Collections

`bookmarks` · `history` · `open_tabs` · `live_tabs` · `tab_groups` · `sessions` · `extensions` · `extension_settings` · `reading_list` · `settings` — all stored as encrypted entries (server-side allowlist) or encrypted snapshots. `send_tab` inbox messages use the `send_tab` AAD though it is not a server collection.

## Security model

1. **Register/Login:** `salt = random 16 B`; `masterKey = PBKDF2-HMAC-SHA256(password, salt, 600000)`; `authKey = HKDF-SHA256(masterKey, salt="helium-syncer-auth-v1", info="auth key")`; `pwKey = HKDF-SHA256(masterKey, salt="helium-syncer-wrap-v1", info="password wrap key")`. Only `authKey` is sent; the server stores `hex(SHA-256(authKey))` and compares in constant time.
2. **Account Data Key:** random 32 bytes generated on the client at registration; `pwWrap = AES-256-GCM(pwKey, iv 12 B, ADK, AAD="helium-syncer-pw-wrap-v1")` is stored on the server. The server never learns the ADK or password.
3. **Data encryption:** `encKey = HKDF-SHA256(ADK, salt="helium-syncer-collection-v1", info="enc:<collection>")`; entries are `base64(nonce(12 B) || AES-256-GCM(encKey, nonce, JSON, AAD="helium-syncer:<collection>:v1"))`. Snapshots and inbox use the same scheme.
4. **Post-quantum ready pairing:** each device generates X25519 + ML-KEM-768 keys and registers both public keys; fingerprint = `sha256_hex(x25519PubB64 + "|" + mlkemPubB64)[:16]`. Pairing wraps the ADK with hybrid KEM: `ss1 = X25519(ephSk, targetX25519Pub)`, `ss2 = ML-KEM-768.Encaps(targetMlkemPub)`, `key = HKDF-SHA256(ss1||ss2, salt="helium-syncer-pq-envelope-v1", info="helium-syncer hybrid x25519 + mlkem768 -> aes-256-gcm v1")`, `wrappedKey = AES-256-GCM(key, nonce, ADK, AAD="helium-syncer pq envelope v1")`, `alg="hybrid-x25519-mlkem768-aes256gcm"`. The recipient unwraps, compares the ADK byte-for-byte and marks the sender paired.
5. **Tokens & invites:** tokens are 32 random bytes base64url; DB stores SHA-256 hash; `LastSeenAt` updates at most every 30 s. Invites are `XXXX-XXXX-XXXX` from a 32-char ambiguity-free alphabet, stored hashed with remaining uses/expiry; registration modes `invite` / `open` / `closed`. Login failures are rate-limited per `clientIP|username`: 20 failed attempts in 5 minutes (429 `rate_limited`).
6. **Server-side limits:** entries ≤ 8 MB decoded (1..500 per append), snapshots ≤ 16 MB, inbox ≤ 1 MB (TTL 7 days default, 30 max), envelopes validated (ephPub 32 B, ML-KEM ciphertext 1088 B, nonce 12 B, wrappedKey 16..512 B), request body ≤ 16 MiB, per-account quota (default 1024 MB) tracks entries + snapshots + inbox and is freed on delete/expiry/history pruning. CORS allows `*`, headers `Authorization, Content-Type`, methods GET/POST/PUT/DELETE/OPTIONS; responses carry `X-Content-Type-Options: nosniff`.
7. **Transport:** beyond localhost, plain HTTP requires `--insecure-http` (or TLS/`--trust-proxy`); HTTPS public URL setting is validated.
8. **Maintenance:** hourly job deletes expired invites and inbox items, and history entries older than each user's `historyDays` (freeing `usedBytes`).

## Native helper trust model

- Separate Go binary (`cmd/heliumyncer-helper`, stdlib only) launched by Helium as native messaging host `com.heliumyncer.helper`.
- Registered per-user: Windows HKCU keys under `Google\Chrome`, `Chromium`, `Helium`; macOS/Linux manifests in candidate `NativeMessagingHosts` directories. `allowed_origins` contains only the server-issued extension ID.
- Reads/writes only inside the configured Helium `dataDir` and helper `stateDir`; extension IDs are validated as `^[a-p]{32}$`; state paths are restricted to `snapshots/<name>` and `staging/<name>` with safe basenames; zip extraction guards against zip-slip.
- Staged changes are applied by a detached watcher only when Helium is not running (lockfile/SingletonLock detection); replaced extension storage is backed up first. A lock file (`watch.lock`) prevents concurrent watchers. See [HELPER.md](HELPER.md).

## Extension UI & i18n

- `extension/options.html/js/css`: 13-section dashboard with a sidebar language selector (English/Turkish).
- `extension/popup.html/js/css`: quick panel with live status, sync/pause, language-reactive strings.
- `extension/lib/i18n.js`: EN/TR dictionary, `t(key, params)`, static `data-i18n` application, error-key mapping, relative time locale; language stored under `hs.lang` (default from `navigator.language`, `tr*` → Turkish else English).
- `/install` page: bilingual EN/TR, language toggle persisted in `localStorage` key `heliumyncer.lang`.
- CRX direct install URLs (`lib/extensions.js`): `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=<major>&acceptformat=crx2,crx3&x=id%3D<id>%26uc`; store fallback `https://chromewebstore.google.com/detail/<id>`; bulk cap 10.

## Repository layout

```
heliumyncer/
  cmd/helium-syncer/       # server + CLI (serve, invite, users, devices, revoke, delete-user, version)
  cmd/heliumyncer-helper/  # native messaging host: prefs, extension storage export/restore, watcher
  cmd/pqcheck/             # Go↔JS PQ envelope compatibility tool (developer)
  internal/server/         # Go server: config, models (GORM), auth, sync, crx, pq, helper, hub, web/install.html
  extension/               # MV3 extension (Heliumyncer)
    manifest.json
    background.js          # service worker: events + message bridge
    lib/                   # crypto, api, store, engine, collections, bookmarks, tabs, extensions, native, i18n, util, pq.js (vendored)
    popup.html/js/css      # quick panel
    options.html/js/css    # full dashboard
    tests/                 # crypto, bookmarks, server-integration, pq-crosscheck
  scripts/tweak.ps1|sh     # Helium flag + install page opener + native helper installer (backed up/reversible)
  deploy/                  # Caddy example (compose + Caddyfile)
  tools/pq-vendor/         # source for the @noble/post-quantum + @noble/curves bundle
  docs/                    # documentation (this folder)
  Dockerfile · docker-compose.yml · Makefile · .env.example
```
