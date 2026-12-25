# Heliumyncer Protocol (v1)

The server advertises `protocol: 1` in `GET /api/v1/info`. Base path is `/api/v1`; JSON request/response bodies (`Content-Type: application/json`); request bodies are capped at 16 MiB. All responses include permissive CORS headers (`Access-Control-Allow-Origin: *`, allowed headers `Authorization, Content-Type`, methods `GET, POST, PUT, DELETE, OPTIONS`) and `X-Content-Type-Options: nosniff`.

## 1. Cryptography

### 1.1 Password and key derivation (client)

```
salt            = randomBytes(16)                      # per account, stored on the server
masterKey       = PBKDF2-HMAC-SHA256(password, salt, 600000) -> 32 B
authKey         = HKDF-SHA256(ikm=masterKey, salt="helium-syncer-auth-v1",  info="auth key") -> 32 B
pwKey           = HKDF-SHA256(ikm=masterKey, salt="helium-syncer-wrap-v1",  info="password wrap key") -> 32 B
ADK             = randomBytes(32)                      # Account Data Key, never sent to the server in plaintext
pwWrap          = AES-256-GCM(pwKey, iv random 12 B, ADK, AAD="helium-syncer-pw-wrap-v1")
                  -> {"v":1,"alg":"AES-256-GCM","n":"<b64 iv>","c":"<b64 ct+tag>"}
authKey -> sent to the server (base64 of 32 bytes); the server stores hex(SHA-256(authKey)) (constant-time comparison).
```

### 1.2 Collection encryption

```
encKey(collection) = HKDF-SHA256(ikm=ADK, salt="helium-syncer-collection-v1", info="enc:<collection>") -> 32 B
data               = base64( nonce(12 B) || AES-256-GCM(encKey, nonce, UTF-8(JSON), AAD="helium-syncer:<collection>:v1") )
```

The server never interprets `data`. The same scheme is used for `snapshots` and `inbox`; `send_tab` inbox messages use `collection="send_tab"` AAD.

Collection names (server allowlist): `bookmarks`, `history`, `open_tabs`, `live_tabs`, `tab_groups`, `sessions`, `extensions`, `extension_settings`, `reading_list`, `settings`.

### 1.3 Post-quantum ready device envelopes

Each device registers two public keys during registration/sign-in: X25519 (32 B) and ML-KEM-768 encapsulation key (FIPS 203, 1184 B).

Device A carries its ADK to device B with a hybrid envelope:

```
ephSk, ephPk              = X25519 key pair
ss1                       = X25519(ephSk, B.x25519Pub)
ss2, mlkemCiphertext      = ML-KEM-768.Encapsulate(B.mlkemPub)      # 32 B, 1088 B
key                       = HKDF-SHA256(ikm=ss1||ss2,
                              salt="helium-syncer-pq-envelope-v1",
                              info="helium-syncer hybrid x25519 + mlkem768 -> aes-256-gcm v1") -> 32 B
nonce                     = randomBytes(12)
wrappedKey                = AES-256-GCM(key, nonce, ADK, AAD="helium-syncer pq envelope v1")

envelope = {
  "alg": "hybrid-x25519-mlkem768-aes256gcm",
  "ephPub": "<b64 32 B>",
  "mlkemCiphertext": "<b64 1088 B>",
  "nonce": "<b64 12 B>",
  "wrappedKey": "<b64 ct+tag>"
}
```

The receiver derives the same key with `ss1 = X25519(B.x25519Priv, ephPub)` and `ss2 = ML-KEM-768.Decapsulate(mlkemCiphertext, B.mlkemPriv)`, opens the ADK and verifies it matches its own ADK. Go (`crypto/ecdh`, `crypto/mlkem`) and JS (`@noble/curves`, `@noble/post-quantum`) implementations are cross-checked in `extension/tests/pq-crosscheck.mjs`.

### 1.4 Device PQ fingerprint

`sha256_hex(x25519PubB64 + "|" + mlkemPubB64)[:16]` — the server returns it as `pqFingerprint` in device views.

## 2. Authentication & devices

- Token: 32 random bytes `base64url`; only `sha256(token)` is stored (`tokens.hash`). Requests use `Authorization: Bearer <token>`. Token/device `lastSeenAt` is updated at most every 30 s.
- Invite code: `XXXX-XXXX-XXXX` (12 chars from a 32-char alphabet excluding ambiguous letters); the DB stores the SHA-256 of the normalized code, remaining uses and optional expiry.
- `POST /api/v1/auth/register` body:
  ```json
  {
    "username": "username", "invite": "XXXX-XXXX-XXXX",
    "salt": "<b64 16B>", "authKey": "<b64 32B>",
    "pwWrap": { ... },
    "device": { "id": "<uuid>", "name": "Home PC", "platform": "windows",
                "x25519Pub": "<b64 32B>", "mlkemPub": "<b64 1184B>" }
  }
  ```
  Validation: username `^[a-z0-9][a-z0-9_.-]{2,31}$` (lowercased), `authKey` 32 bytes, `pwWrap` JSON object ≤ 8192 bytes, device `id` UUID, name truncated to 80 runes (default `Device`), platform ≤ 48 chars, keys as above. Response: `{token, userId, username, deviceId, pwWrap, quotaBytes, historyDays}`. Registration mode `invite` requires a valid invite; `closed` returns 403 `registration_closed`; `open` needs no invite. Duplicate username → `409 username_taken`.
- `GET /api/v1/auth/salt?username=` → `{username, salt}` (404 `user_not_found` if missing).
- `POST /api/v1/auth/login` body `{username, authKey, device}`. The device is created if missing; if present its name/platform/public keys are updated. Response contains `token`, `userId`, `username`, `deviceId`, `pwWrap`, `quotaBytes`, `historyDays`.
- `POST /api/v1/auth/change-password` `{authKey, pwWrap}` — updates the verifier/wrap; the current device token stays valid and all other tokens are deleted.
- `POST /api/v1/auth/logout` — deletes the current token.
- `GET /api/v1/me` — `{userId, username, createdAt, quotaBytes, usedBytes, historyDays, device, devices, entries, snapshots, inbox, headSeq, publicUrl, serverVersion, extensionId, extensionVer, registration}`.
- `GET /api/v1/devices` — `{devices:[{id, name, platform, createdAt, lastSeenAt, current, x25519Pub, mlkemPub, pqAlg, pqFingerprint}]}`.
- `DELETE /api/v1/devices/{id}` — deletes the device, its tokens, inbox items and envelopes. Revoking the current device signs it out.
- `POST /api/v1/keys/envelopes` — `{to, alg, ephPub, mlkemCiphertext, nonce, wrappedKey}` → `201 {id, createdAt}`; validates target device ownership, `alg == "hybrid-x25519-mlkem768-aes256gcm"`, `ephPub` 32 B, `mlkemCiphertext` 1088 B, `nonce` 12 B, `wrappedKey` 16..512 B. `GET /api/v1/keys/envelopes` returns envelopes addressed to the current device: `{envelopes:[{id, fromDevice, fromDeviceName, alg, ephPub, mlkemCiphertext, nonce, wrappedKey, createdAt}]}`. `DELETE /api/v1/keys/envelopes/{id}` acknowledges (only if addressed to the current device).
- Login rate limit: 20 failed attempts per IP + username in 5 minutes → `429 rate_limited`.

## 3. Sync flow

### 3.1 Entries

`POST /api/v1/sync/append`
```json
{ "entries": [ { "collection": "bookmarks", "data": "<b64 nonce||ct>", "ts": 1798068860000 } ] }
```
- 1..500 entries; each `collection` must be in the allowlist; `data` must be non-empty base64 and decoded size ≤ 8 MB (`entry_too_large`); total account quota default 1024 MB (`quota_exceeded`).
- Every entry gets an increasing `seq` (uint64); response `{seqs, head, usedBytes}`.
- Change entries are returned as `{seq, collection, deviceId, data, ts, createdAt}`.

`GET /api/v1/sync/changes?since=<seq>&limit=&collections=a,b`
- Returns entries with `seq > since` in ascending order: `{entries, head, hasMore}`.
- `limit` default 500, max 1000. `collections` filters by comma-separated valid collection names.
- The client does not apply entries from its own `deviceId` but advances the cursor. If `head < since` (server data was reset), the client resets the cursor to 0.

`GET /api/v1/sync/watch?since=<seq>&timeout=<sec>`
- `timeout` default 25 s, max 60 s (≤ 0 falls back to 25 s).
- If `head > since`, returns immediately `{changed:true, head}`.
- Otherwise waits until a new entry/snapshot/inbox/envelope is written for the user (per-user in-memory hub) or the timeout expires: `{changed:true, head}` or `{changed:false, head}`. Subscription is cleaned up when the request context closes.

`GET /api/v1/sync/state` — `{head, usedBytes, quotaBytes, historyDays, entries, snapshots, inbox, envelopes, devices}`.

### 3.2 Payload schemas (encrypted JSON)

| Collection | Schema |
|---|---|
| `bookmarks` | `{deviceId, deviceName, ts, tree:{v:1, roots:[{slot, title, children:[{title,url}|{title,children}]}]}}` — full tree snapshot; union merge on conflict with pending local changes |
| `history` | `{deviceId, deviceName, ts, visits:[{url, title, visitTime}]}` — batch |
| `open_tabs` | `{deviceId, deviceName, ts, tabs:[{key,url,title,pinned,active,index,windowIndex,groupKey,groupTitle,groupColor,groupCollapsed}], groups:[...]}` |
| `live_tabs` | `{deviceId, deviceName, ts, mode:"off"|"all"|"pinned_grouped", tabs:[...], groups:[...]}` |
| `tab_groups` | `{deviceId, deviceName, ts, groups:[{key,title,color,collapsed,tabs:[{url,title,pinned}]}]}` |
| `sessions` | `{deviceId, deviceName, ts, kind:"current", windows:[{focused, tabs:[{url,title,pinned,groupTitle,groupColor,groupCollapsed}]}]}` |
| `extensions` | `{deviceId, deviceName, ts, extensions:[{id,name,shortName,version,enabled,description,installType,mayDisable,homepageUrl,updateUrl,optionsUrl,isSelf,type}]}` |
| `extension_settings` | `{extId, name, label, ts, deviceId, deviceName, dataB64, format?, helper?}` — append-only; client keeps the latest bundle per `extId`. `format:"zip"` + `helper:true` mark native-helper storage backups; manual bundles carry arbitrary base64 data. |
| `reading_list` | `{deviceId, deviceName, ts, entries:[{url,title,hasBeenRead,creationTime,lastUpdateTime}]}` |
| `settings` | `{deviceId, deviceName, ts, privacy:{"area.key":{value,levelOfControl}}, prefs:{...}, profilePrefs?:{homepage?, homepageIsNewTab?, showHomeButton?, restoreOnStartup?, startupUrls?, downloadDir?, promptForDownload?}}` |

`profilePrefs` uses camelCase keys mapped by the native helper to Chromium `Preferences`; `restoreOnStartup` is `1` (restore last session), `4` (open specific pages) or `5` (new tab); `showHomeButton` may be `null` (skip); `startupUrls` max 100 entries (≤ 2048 chars each).

**Apply rules (client):** if a collection preference is disabled, remote entries are not applied. Bookmarks: pending local changes → union merge, otherwise remote tree applied. `live_tabs`: updates per-device state and reconciles the mirror window if `liveTabs` is enabled. `extension_settings`: latest bundle per extension is kept in remote state (download/restore is UI-driven). `settings`: applies `chrome.privacy`, merges `prefs`, and stages `profilePrefs` via the native helper when present and changed.

### 3.3 Snapshots (versions / restore)

- `POST /api/v1/snapshots` `{collection, label, data}` → `201 {id, collection, label, deviceId, deviceName, size, createdAt}`. Collection must be valid; `data` non-empty base64 ≤ 16 MB (`snapshot_too_large`); `label` ≤ 160 runes; quota applies.
- `GET /api/v1/snapshots?collection=&limit=` → `{snapshots:[{id, collection, label, deviceId, deviceName, size, createdAt}]}` newest first; `limit` default 200, max 500.
- `GET /api/v1/snapshots/{id}` → metadata + `data` (must belong to the user).
- `DELETE /api/v1/snapshots/{id}` → frees quota.
- Snapshot `data` is the payload encrypted with the same collection AAD (e.g. a `bookmarks` snapshot has the `bookmarks` schema; a `settings` snapshot may include `profilePrefs`).
- Client: manual versions + automatic snapshots for `bookmarks/settings/reading_list/sessions` (hash changed, ≥10 min since last auto), newest 30 per collection kept.

### 3.4 Inbox (send tab)

- `POST /api/v1/inbox` `{to, kind, data, ttlSec}` — `to` required target device; `kind` matches `[a-z][a-z0-9_]{1,31}` (e.g. `send_tab`); `data` non-empty base64 ≤ 1 MB (`message_too_large`); `ttlSec` ≤ 0 → 7 days, max 30 days. Response `201 {id, expiresAt}`. `send_tab` data is `{kind:"send_tab", v:1, url, title, sentAt}` encrypted with the `send_tab` AAD. Quota applies.
- `GET /api/v1/inbox` — unexpired items addressed to the current device: `{items:[{id, fromDevice, kind, data, createdAt, expiresAt}]}`.
- `DELETE /api/v1/inbox/{id}` — target device ack; frees quota.

## 4. Extension distribution, install page & native helper

- Server signs CRX3 with `extension-key.pem` (RSA 2048) in the data directory (generated on first start if missing). Extension ID = hex nibbles of `sha256(SPKI public key)[:16]` mapped `0-9a-f` → `a-p`.
- `GET /ext/helium-syncer.crx`: CRX3 (`Cr24`, version 3, header length, protobuf `CrxFileHeader` with `sha256_with_rsa` proof + `signed_header_data` = `SignedData{crx_id}`, zip payload). `manifest.json` inside gets `update_url: "<publicUrl>/ext/update.xml"`.
- `GET /ext/update.xml`: Omaha `gupdate` XML (`appid`, `codebase`, `version`, `status="ok"`).
- `GET /ext/helium-syncer.zip`: zip for unpacked installation (no `update_url` injected).
- `GET /ext/helper/{target}`: prebuilt native helper binaries; targets `windows-amd64`, `windows-arm64`, `linux-amd64`, `linux-arm64`, `darwin-amd64`, `darwin-arm64`; filename `heliumyncer-helper-<target>` (+ `.exe` on Windows); served from `HELIUM_SYNCER_HELPERS_DIR` (default `/helpers`) with attachment disposition and range support; unknown/missing → `404 helper_not_found`.
- `GET /install`: bilingual EN/TR install page (auto-detect + toggle) with CRX/ZIP links, tweak commands, server/extension info, and feature/security notes.
- `GET /scripts/tweak.ps1`, `GET /scripts/tweak.sh`: with Helium closed, backs up `Local State` to `Local State.helium-syncer.bak`, sets `extension-mime-request-handling@2` in `browser.enabled_labs_experiments`, installs the native helper from `/ext/helper/{target}` (manifest + config + registry/dirs; non-fatal), and opens `<publicUrl>/install`. `-Undo`/`--undo` restores `Local State` from the backup.
- `GET /`: redirects to `/install`. `GET /favicon.ico` → 204.

## 5. Maintenance

An hourly background job removes expired invites, expired inbox items, and history entries older than each user's `historyDays` (when > 0), freeing quota.

## 6. Error format

```json
{ "error": { "code": "invalid_invite", "message": "invite code already used" } }
```

Codes used by the server: `bad_json`, `crx_error`, `db_error`, `device_exists`, `device_not_found`, `device_revoked`, `entry_too_large`, `helper_not_found`, `internal_error`, `invalid_auth_key`, `invalid_collection`, `invalid_credentials`, `invalid_data`, `invalid_device`, `invalid_entries`, `invalid_envelope`, `invalid_invite`, `invalid_kind`, `invalid_pw_wrap`, `invalid_salt`, `invalid_username`, `invite_required`, `message_too_large`, `missing_target`, `not_found`, `quota_exceeded`, `rate_limited`, `registration_closed`, `snapshot_not_found`, `snapshot_too_large`, `token_error`, `unauthorized`, `unsupported_alg`, `user_not_found`, `username_taken`, `zip_error`.

Native helper responses use their own `{ok:true|false, code?, error?}` shape (see [HELPER.md](HELPER.md)).
