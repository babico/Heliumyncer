# Architecture & security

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

Full wire contract: [PROTOCOL.md](PROTOCOL.md).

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
  docs/                    # this documentation
```
