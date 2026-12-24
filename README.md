# Heliumyncer

**Self-hosted, end-to-end encrypted (E2EE), post-quantum ready sync system for the Helium browser.**

Go server (GORM + SQLite) + Manifest V3 browser extension + Helium tweak scripts + Docker. Comes up with a single `docker compose up`; serves its own extension and auto-updates it from your server.

> Repo: https://github.com/babico/Heliumyncer · Version: `0.1.0` · Protocol: `1`

**Languages:** **English** | [Türkçe](README.tr.md)

---

## Features (the full requested list)

| Feature | Status | How it works |
|---|---|---|
| **Bookmarks** | ✅ | Portable tree (`{roots:[...]}`); native Chromium IDs are not synced. Matching nodes are merged on first sync; if two devices changed at the same time, a **union merge** is applied (neither side is overwritten). |
| **History** | ✅ | New visits are uploaded in encrypted batches; other devices' visits are added to a searchable archive with their real timestamps. Visits from the last 7 days are also imported into the browser's own history (API limitation: visits are recorded as "now"). |
| **Open tabs (list)** | ✅ | Each device periodically publishes a snapshot of its open tabs; other devices' lists are shown and can be opened with one click. |
| **Send tab** | ✅ | The active tab (or the context menu) is sent as an encrypted `send_tab` message into the target device's inbox; the target opens the tab and shows a notification. |
| **Live tab mirror** | ✅ | Tabs of the focused window (all, or only pinned + grouped) are published encrypted whenever they change; other devices mirror them in real time in a separate, hidden "mirror" window (open/close/navigate/pin/reorder/tab group). Mirror windows are not published back (no loop). |
| **Tab groups** | ✅ | Group title, color and collapsed state travel with open tabs / live mirror / session snapshots and are recreated on restore. |
| **Sessions / snapshot** | ✅ | Snapshot of open windows/tab groups (the `sessions` collection) plus named session versions. Another device's latest session or any saved session version can be restored with one click. |
| **Extension list + status** | ✅ | Installed extensions and their enabled/disabled state are synced per device via `chrome.management`; other devices' lists are visible. |
| **Extension install** | ✅ | Extensions missing on this device (but installed elsewhere) are listed; the **Install** button opens the Chrome Web Store page. (Chromium extensions cannot silently install other extensions.) |
| **Extension settings** | ✅ | Heliumyncer syncs its own settings automatically. Since the browser does not let an extension read other extensions' storage, other extensions' settings are uploaded as **encrypted settings bundles** (JSON/text), carried across devices and downloadable. |
| **Reading list** | ✅ | `chrome.readingList` entries (URL, title, read state) are synced bidirectionally. The feature is disabled when the API is unavailable. |
| **Settings** | ✅ | Supported browser privacy settings reachable through `chrome.privacy` (network/services/websites) plus Heliumyncer preferences. Internal `Preferences` fields such as theme/homepage are out of scope because the extension API cannot reach them. |
| **Versions / restore** | ✅ | Encrypted snapshots per collection: manual version save, automatic backups (every 10 min when changed, last 30 per collection), listing, restore and delete. |
| **E2EE — post-quantum ready** | ✅ | Data is encrypted on-device with AES-256-GCM (ADK-based). Device key sharing uses **hybrid X25519 + ML-KEM-768** + AES-256-GCM envelopes. The server only ever sees ciphertext. |
| **Built from scratch in Go** | ✅ | The server is pure Go (`net/http`, `crypto/*`). |
| **ORM (GORM + SQLite)** | ✅ | All database access goes through **GORM** (`gorm.io/gorm`): 8 models (`User`, `Invite`, `Token`, `Device`, `Entry`, `Snapshot`, `InboxItem`, `Envelope`), automatic schema via `AutoMigrate`, pure-Go SQLite driver (`github.com/glebarez/sqlite`, no CGO), WAL + single connection. Details: [Database & ORM](#database--orm-gorm). |
| **Docker** | ✅ | Multi-stage `Dockerfile` (Go build → distroless nonroot), `docker-compose.yml`, **host bind mount (`./data:/data`)** — no named volume. |
| **Server-hosted extension** | ✅ | The extension is embedded in the server; `/ext/helium-syncer.crx` (CRX3, RSA-signed) + `/ext/helium-syncer.zip` + `/scripts/tweak.ps1` + `/scripts/tweak.sh` + `/install` page. |
| **Helium tweak + install page** | ✅ | With Helium closed, the tweak script adds the `extension-mime-request-handling@2` flag to `Local State` (backs it up, reversible) and opens the `/install` page. |
| **Auto-update** | ✅ | The server's `update_url` is written into the CRX manifest (`/ext/update.xml`, Omaha `gupdate` format). When the server is restarted with a new version, the extension updates from there (the CRX is signed with `extension-key.pem` in the data directory; the extension ID stays stable). |
| **Windows / macOS / Linux** | ✅ | The extension works on all desktop Chromium platforms; the tweak is served both as PowerShell (Windows) and POSIX shell (macOS/Linux). The server runs on Linux/macOS/Windows. |

### Out of scope / known limitations

- **Passwords/autofill and cookies**: not exposed by Chromium extension APIs; not synced.
- **History timestamps**: other devices' visits show their real timestamps in the archive; visits imported into the browser's own history (last 7 days) are recorded as "now".
- **Extension settings**: other extensions' internal `chrome.storage` data cannot be read directly; the upload/download settings bundle approach is used.
- **Settings**: limited to settings reachable through `chrome.privacy`.
- **Extension install**: the store page opens for missing extensions (automatic installation is blocked by Chromium).
- **Local secret key**: the ADK is stored in the clear in `chrome.storage.local` inside the browser profile; the profile disk is trusted (same as other Chromium extensions).
- **One account / profile**: one Heliumyncer account per browser profile.
- **Auto-update**: depends on Chromium's `update_url` check schedule; restarting the browser may be needed for an immediate update.
- **Mobile**: the extension targets desktop Chromium.

---

## Architecture

```
┌────────────────────────────── Device A (Helium + Heliumyncer extension) ─────────────────────────────┐
│  bookmark/history/tabs/tabGroups/management/readingList/privacy events                              │
│        │                                                                                             │
│        ▼                                                                                             │
│  Service Worker (background.js → lib/engine.js)                                                      │
│   • dirty queue + debounce + 1 min alarm + long-poll watch                                           │
│   • lib/crypto.js: PBKDF2-SHA256(600k) → authKey + pwKey; ADK → HKDF → AES-256-GCM                  │
│   • lib/collections.js: per-collection payload build / apply / merge                                 │
│   • lib/bookmarks.js · lib/tabs.js · lib/extensions.js                                               │
└───────────────────────────────────────────────┬──────────────────────────────────────────────────────┘
                                                │ HTTPS (or trusted LAN/Tailscale HTTP)
                                                ▼
┌────────────────────────────── Heliumyncer server (Go + GORM/SQLite, Docker) ────────────────────────┐
│  /api/v1/auth/*     invite-only registration, salt, login, hashed tokens, device list, change pw     │
│  /api/v1/sync/*     append (opaque entry) · changes (seq cursor) · watch (long-poll) · state         │
│  /api/v1/snapshots  encrypted versions (list/get/create/delete)                                      │
│  /api/v1/inbox      encrypted messages for a device (send_tab)                                       │
│  /api/v1/keys/*     hybrid PQ key envelopes (X25519 + ML-KEM-768)                                    │
│  /ext/*             CRX3 (RSA), ZIP, update.xml · /scripts/tweak.* · /install                        │
│  SQLite (GORM): users, invites, tokens, devices, entries, snapshots, inbox_items, envelopes         │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### Collections

`bookmarks` · `history` · `open_tabs` · `live_tabs` · `tab_groups` · `sessions` · `extensions` · `extension_settings` · `reading_list` · `settings` — all stored in the encrypted `entries` stream or in `snapshots`.

### Security model

1. **Register/Login:** Password → `PBKDF2-SHA256(password, salt, 600000)` → `masterKey`; `HKDF(masterKey, "helium-syncer-auth-v1")` → `authKey` (sent to the server; the server stores its SHA-256); `HKDF(masterKey, "helium-syncer-wrap-v1")` → `pwKey`.
2. **ADK:** A random 32-byte **Account Data Key** is generated when the account is created; `pwWrap = AES-256-GCM(pwKey, ADK)` is stored on the server. The server knows neither the ADK nor the password; a new device unwraps `pwWrap`.
3. **Data encryption:** Collection key `HKDF(ADK, "helium-syncer-collection-v1", "enc:<collection>")`; every entry uses a random 12-byte nonce + AES-256-GCM with AAD `helium-syncer:<collection>:v1`. The server only sees `base64(nonce||ciphertext+tag)`.
4. **Post-quantum ready:** Each device generates an X25519 + ML-KEM-768 (FIPS 203) key pair and registers its public keys at register/login. With "PQ Pair" a device wraps the ADK to the target device's public keys using a **hybrid KEM**: `ss = HKDF(X25519(ephSk, targetX25519Pub) || ML-KEM-768.Encaps(targetMlkemPub))` → AES-256-GCM(ADK). The target unwraps it with its own private keys and verifies the ADK matches. Symmetric AES-256-GCM encryption is also considered post-quantum safe against "store-now-decrypt-later" threats.
5. **Server side:** Tokens are random 32 bytes, stored as SHA-256 hashes in the DB; invite codes are hashed, single-use/expiring; login attempts are rate-limited per IP+user; device revocation deletes tokens; size/quota checks; plain HTTP beyond localhost requires `--insecure-http`.

Full contract: [`docs/PROTOCOL.md`](docs/PROTOCOL.md).

---

## Repository layout

```
heliumyncer/
  cmd/helium-syncer/       # server + CLI (serve, invite, users, devices, revoke, delete-user)
  cmd/pqcheck/             # Go↔JS PQ envelope compatibility tool (developer)
  internal/server/         # Go server: config, models (GORM), auth, sync, crx, pq, hub, web/install.html
  extension/               # MV3 extension (Heliumyncer)
    manifest.json
    background.js          # service worker: events + message bridge
    lib/                   # crypto, api, store, engine, collections, bookmarks, tabs, extensions, pq.js (vendored)
    popup.html/js/css      # quick panel
    options.html/js/css    # full dashboard
    tests/                 # crypto, bookmarks, server-integration, pq-crosscheck
  scripts/tweak.ps1|sh     # Helium flag + install page opener (backed up/reversible)
  deploy/                  # Caddy example
  tools/pq-vendor/         # source for the @noble/post-quantum + @noble/curves bundle
  Dockerfile · docker-compose.yml · Makefile
  docs/PROTOCOL.md
```

---

## Quick start (Docker, homelab / LAN)

```bash
git clone https://github.com/babico/Heliumyncer.git heliumyncer && cd heliumyncer
mkdir -p data && chown -R 1000:1000 data   # host bind mount; if your UID/GID differs: UID=$(id -u) GID=$(id -g) docker compose up -d
# Default: http://<host>:8799, LAN HTTP, invite-only
PUBLIC_URL=http://192.168.1.10:8799 docker compose up -d --build
docker compose logs helium-syncer        # prints the first invite code
```

- Health: `curl http://192.168.1.10:8799/healthz` → `ok`
- Info: `curl http://192.168.1.10:8799/api/v1/info`
- Install page: `http://192.168.1.10:8799/install`
- Data: **host bind mount `./data` → `/data`** (`./data/helium-syncer.db` + `./data/extension-key.pem`). No named volume; back up by copying the folder. `extension-key.pem` determines the extension ID and the auto-update signature — back up both.
- The container runs as `user: "${UID:-1000}:${GID:-1000}"` (host user instead of distroless nonroot); `./data` must be writable. On Linux with another user: `sudo chown -R $(id -u):$(id -g) data` or `UID=$(id -u) GID=$(id -g) docker compose up -d`.
- Migrating from an old named volume (`helium-syncer-data`): stop the container, `docker run --rm -v helium-syncer-data:/from -v "$PWD/data:/to" alpine:3.20 sh -c 'cp -a /from/. /to/ && chown -R 1000:1000 /to'`, then `docker compose up -d --build`.
- Invite: `docker exec helium-syncer /helium-syncer invite --data /data`
- Users: `docker exec helium-syncer /helium-syncer users --data /data`
- Devices: `docker exec helium-syncer /helium-syncer devices <user> --data /data`
- Revoke device: `docker exec helium-syncer /helium-syncer revoke <device-id> --data /data`
- Delete user: `docker exec helium-syncer /helium-syncer delete-user <user> --data /data`

### Environment variables

| Variable | CLI flag | Default | Description |
|---|---|---|---|
| `HELIUM_SYNCER_ADDR` | `--addr` | `127.0.0.1:8080` (Docker: `:8080`) | Listen address |
| `HELIUM_SYNCER_DATA` | `--data` | OS-specific (Docker: `/data`) | Data directory |
| `HELIUM_SYNCER_PUBLIC_URL` | `--public-url` | auto on localhost | Base URL used by clients |
| `HELIUM_SYNCER_INSECURE_HTTP` | `--insecure-http` | `false` | Allow plain HTTP beyond localhost (trusted LAN/Tailscale only) |
| `HELIUM_SYNCER_TRUST_PROXY` | `--trust-proxy` | `false` | Trust reverse-proxy headers |
| `HELIUM_SYNCER_REGISTRATION` | `--registration` | `invite` | `invite` · `open` · `closed` |
| `HELIUM_SYNCER_QUOTA_MB` | `--quota-mb` | `1024` | Per-account quota |
| `HELIUM_SYNCER_HISTORY_DAYS` | `--history-days` | `90` | History retention on the server |
| `HELIUM_SYNCER_TLS_CERT` / `_KEY` | `--tls-cert/--tls-key` | — | Direct HTTPS |
| `HELIUM_SYNCER_LOG_FILE` | `--log-file` | stderr | Log file |

### HTTPS (reverse proxy: Nginx Proxy Manager or Caddy)

The server is meant to sit behind an HTTPS reverse proxy. Both **Nginx Proxy Manager** and **Caddy** are supported; pick whichever fits your setup. In both cases set the project `.env` (see [`.env.example`](.env.example)):

```dotenv
PORT=8799
PUBLIC_URL=https://heliumyncer.example.com
INSECURE_HTTP=false
TRUST_PROXY=true
REGISTRATION=invite
```

then recreate the container. The extension's `update_url`, install page and scripts automatically use the HTTPS public URL.

#### Option A — Nginx Proxy Manager (existing proxy)

1. **Add Proxy Host:**
   - Domain: `heliumyncer.<your-domain>`
   - Scheme: `http`, Forward host: `<docker-host-ip>`, Forward port: `8799` (published host port)
   - Or, if NPM shares a Docker network with the container: attach both to that network and forward to `helium-syncer:8080` (container name + internal port).
   - Enable **Websockets Upgrade**
2. **SSL tab:** select your wildcard/domain Let's Encrypt certificate, enable **Force SSL**, **HTTP/2** and **HSTS**.
3. Run `docker compose up -d`.

#### Option B — Caddy (automatic HTTPS in the same compose project)

`deploy/docker-compose.caddy.yml` + `deploy/Caddyfile` start Heliumyncer together with Caddy; Caddy obtains and renews Let's Encrypt certificates automatically (ports 80/443 must be reachable).

```bash
cd heliumyncer
SYNC_DOMAIN=heliumyncer.example.com PUBLIC_URL=https://heliumyncer.example.com \
  docker compose -f deploy/docker-compose.caddy.yml up -d --build
```

`deploy/Caddyfile` reverse-proxies to the container on port 8080:

```caddyfile
{$SYNC_DOMAIN:sync.example.com} {
	encode zstd gzip
	reverse_proxy helium-syncer:8080
}
```

---

## Database & ORM (GORM)

The server performs all database access through **GORM** (`gorm.io/gorm`). The driver is pure-Go SQLite (`github.com/glebarez/sqlite`): no CGO, so it runs cleanly in the distroless static image. The schema is created/updated automatically on startup via `AutoMigrate` in `OpenDB()` inside `internal/server/models.go`.

| Model | Table | What it stores |
|---|---|---|
| `User` | `users` | username, PBKDF2 salt, `SHA-256(authKey)` verifier, `pwWrap` (password-wrapped ADK), quota and history settings, usage |
| `Invite` | `invites` | invite code hash, remaining uses, expiry |
| `Token` | `tokens` | SHA-256 hash of the bearer token, bound user/device, last seen |
| `Device` | `devices` | device name/platform, X25519 and ML-KEM-768 public keys |
| `Entry` | `entries` | encrypted sync entries: increasing `seq` primary key, collection, device, `base64(nonce \|\| ciphertext+tag)`, size |
| `Snapshot` | `snapshots` | encrypted version/restore points: collection, label, data, size |
| `InboxItem` | `inbox_items` | encrypted per-device messages (`send_tab`), TTL |
| `Envelope` | `envelopes` | hybrid PQ key envelopes: ephemeral X25519 public key, ML-KEM-768 ciphertext, nonce, wrapped ADK |

- **Connection:** single connection (`MaxOpenConns(1)`), `PRAGMA journal_mode=WAL`, `PRAGMA busy_timeout=5000`, `PRAGMA foreign_keys=ON` — prevents `SQLITE_BUSY` under concurrent HTTP handlers.
- **File:** `./data/helium-syncer.db` (host bind mount, `./data:/data`). Because of WAL mode, `helium-syncer.db-wal` and `helium-syncer.db-shm` files live next to it.
- **Backup:** stop the container (`docker compose stop helium-syncer`) and copy the whole `data/` folder; at minimum take the `.db`, `-wal` and `-shm` triple together. Back up `extension-key.pem` too.
- **CLI:** `invite`, `users`, `devices`, `revoke`, `delete-user` use the same GORM models and can be run while the server is up.

---

## Connecting Helium

1. **Close Helium completely** (all windows).
2. Run the tweak script:
   - **Windows PowerShell:**
     ```powershell
     $env:HELIUM_SYNCER_SERVER='http://192.168.1.10:8799'; irm 'http://192.168.1.10:8799/scripts/tweak.ps1' | iex
     ```
   - **macOS / Linux:**
     ```sh
     curl -fsSL 'http://192.168.1.10:8799/scripts/tweak.sh' | sh -s -- --server 'http://192.168.1.10:8799'
     ```
   - Undo: `-Undo` / `--undo`.
3. The tweak opens Helium on `http://192.168.1.10:8799/install`. **Install extension** → **Add extension**.
4. On the settings page that opens, **Create account**: invite code + username + password (min. 8 characters) + device name.
5. Repeat the same steps on other devices and **Sign in**.
6. After the first sync the extension updates itself from the server (`/ext/update.xml`).

> The tweak only adds `extension-mime-request-handling@2` to the `browser.enabled_labs_experiments` list in `Local State`; on first run it backs up the file as `Local State.helium-syncer.bak`.

### Manual install (without the tweak)

Download the zip via the **Download unpacked ZIP** link on the `/install` page, extract it, then go to `chrome://extensions` → Developer mode → **Load unpacked**. Note: auto-update for a non-store install requires the tweak flag; the CRX path requires that flag as well.

---

## Development & tests

```bash
# Go server tests (auth, invite, sync, watch, snapshot, inbox, PQ, CRX)
go test ./...

# JS crypto tests (PBKDF2/HKDF, ADK wrap, AES-GCM, hybrid PQ)
node extension/tests/crypto.test.mjs
node extension/tests/bookmarks.test.mjs

# Go ↔ JS PQ envelope compatibility (ML-KEM-768 seed derivation + X25519 + HKDF + AES-GCM)
node extension/tests/pq-crosscheck.mjs

# JS crypto/API ↔ real Go server integration
go run ./cmd/helium-syncer serve --addr 127.0.0.1:8899 --data /tmp/hs-it --registration open &
node extension/tests/server-integration.mjs http://127.0.0.1:8899
```

`extension/lib/pq.js` is a vendored bundle (`@noble/post-quantum/ml-kem` + `@noble/curves/ed25519` x25519). To rebuild it:

```bash
cd tools/pq-vendor && npm install
cd ../.. && make pq-vendor
```

The server signs the CRX at runtime with `extension-key.pem` from the data directory; the embedded extension files are compiled into the binary via `embed.go`.

---

## API summary

| Endpoint | Auth | Description |
|---|---|---|
| `GET /healthz`, `GET /api/v1/info` | — | Status, version, protocol, PQ info, extension ID/version |
| `GET /api/v1/auth/salt?username=` | — | Salt for login |
| `POST /api/v1/auth/register` | invite (per mode) | Account + device + token |
| `POST /api/v1/auth/login` | — | Add/update device + token + `pwWrap` |
| `POST /api/v1/auth/logout`, `/change-password` | Bearer | Logout / change password |
| `GET /api/v1/me` | Bearer | Profile + quota + counters |
| `GET/POST /api/v1/devices`, `DELETE /devices/{id}` | Bearer | Device list / revoke |
| `POST/GET/DELETE /api/v1/keys/envelopes` | Bearer | Hybrid PQ key envelopes |
| `POST /api/v1/sync/append` | Bearer | Append encrypted entries (1..500) |
| `GET /api/v1/sync/changes?since=&limit=&collections=` | Bearer | Encrypted change stream |
| `GET /api/v1/sync/watch?since=&timeout=` | Bearer | Long-poll wake-up |
| `GET /api/v1/sync/state` | Bearer | Head/counters/quota |
| `POST/GET/DELETE /api/v1/snapshots` | Bearer | Encrypted versions |
| `POST/GET/DELETE /api/v1/inbox` | Bearer | Encrypted per-device message (send_tab) |
| `GET /ext/update.xml`, `/ext/helium-syncer.crx`, `/ext/helium-syncer.zip` | — | Extension distribution + auto-update |
| `GET /scripts/tweak.ps1`, `/scripts/tweak.sh`, `/install`, `/` | — | Tweak scripts + install page |

Full request/response schemas: [`docs/PROTOCOL.md`](docs/PROTOCOL.md).

---

## License

**WTFPL v2** — Copyright (C) 2026 Müslüm Barış Korkmazer. Full text: [`LICENSE`](LICENSE).
