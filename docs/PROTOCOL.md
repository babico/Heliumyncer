# Heliumyncer Protocol (v1)

The server protocol is advertised as `protocol: 1` in `GET /api/v1/info`.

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
authKey -> sent to the server; the server stores hex(SHA-256(authKey)) (constant-time comparison).
```

### 1.2 Collection encryption

```
encKey(collection) = HKDF-SHA256(ikm=ADK, salt="helium-syncer-collection-v1", info="enc:<collection>") -> 32 B
data               = base64( nonce(12 B) || AES-256-GCM(encKey, nonce, UTF-8(JSON), AAD="helium-syncer:<collection>:v1") )
```

The server never interprets `data`. The same scheme is used for `snapshots` and `inbox` records; `send_tab` inbox messages are encrypted with the `collection="send_tab"` AAD.

Collection names: `bookmarks`, `history`, `open_tabs`, `live_tabs`, `tab_groups`, `sessions`, `extensions`, `extension_settings`, `reading_list`, `settings`.

### 1.3 Post-quantum ready device envelopes

Each device registers two public keys during registration/sign-in:

- X25519 public key (32 B)
- ML-KEM-768 encapsulation key (FIPS 203, 1184 B)

Device A carries its ADK to device B with the following hybrid envelope:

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

The receiver derives the same key with `ss1 = X25519(B.x25519Priv, ephPub)` and `ss2 = ML-KEM-768.Decapsulate(mlkemCiphertext, B.mlkemPriv)`, opens the ADK and verifies that it matches its own ADK. The Go (`crypto/ecdh`, `crypto/mlkem`) and browser (`@noble/curves`, `@noble/post-quantum`) implementations are cross-checked against each other with `extension/tests/pq-crosscheck.mjs`.

### 1.4 Device PQ fingerprint

`sha256_hex(x25519PubB64 + "|" + mlkemPubB64)[:16]` — the server and the client use the same format.

---

## 2. Authentication & devices

- Token: 32 random bytes `base64url`; only `sha256(token)` is stored in the DB. Requests use `Authorization: Bearer <token>`.
- Invite code: `XXXX-XXXX-XXXX` (32-character alphabet, excluding easily confused letters); the DB stores the SHA-256 of its normalized form, remaining uses and an optional expiry.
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
  Response: `{token, userId, username, deviceId, pwWrap, quotaBytes, historyDays}`. If the registration mode is `invite`, an invite is required; `closed` returns 403; `open` needs no invite.
- `GET /api/v1/auth/salt?username=` → `{username, salt}` (404 if the user does not exist).
- `POST /api/v1/auth/login` body: `{username, authKey, device}`. The device is created if missing; if present, its name/platform/public keys are updated. The response contains `pwWrap` (the client opens the ADK).
- `POST /api/v1/auth/change-password` `{authKey, pwWrap}` — the current device token stays valid, other tokens are deleted.
- `POST /api/v1/auth/logout` — deletes the current token.
- `GET /api/v1/me` — profile, quota/usage, device/entry/snapshot/inbox counts, head seq.
- `GET /api/v1/devices` — devices + PQ public keys + fingerprint.
- `DELETE /api/v1/devices/{id}` — deletes the device, its tokens, inbox and envelope records.
- `POST /api/v1/keys/envelopes` — `{to, alg, ephPub, mlkemCiphertext, nonce, wrappedKey}`; `GET` returns the target device's envelopes; `DELETE /{id}` acknowledges them.
- Login rate limit: 20 failed attempts per IP + user in 5 minutes.

---

## 3. Sync flow

### 3.1 Entries

`POST /api/v1/sync/append`
```json
{ "entries": [ { "collection": "bookmarks", "data": "<b64 nonce||ct>", "ts": 1798068860000 } ] }
```
- 1..500 entries; decoded size per entry ≤ 8 MB; total account quota defaults to 1024 MB.
- Every entry gets a globally increasing `seq` (uint64); the response is `{seqs, head, usedBytes}`.
- Entries are returned as `(seq, collection, deviceId, data, ts, createdAt)`.

`GET /api/v1/sync/changes?since=<seq>&limit<=1000>&collections=a,b`
- Returns `seq > since` entries in ascending order: `{entries, head, hasMore}`.
- The client does not apply entries from its own `deviceId`, but still advances the cursor.
- If `head < since` (server data was reset), the client resets the cursor to 0.

`GET /api/v1/sync/watch?since=<seq>&timeout<=60`
- If `head > since`, immediately returns `{changed:true, head}`.
- Otherwise waits until a new entry/snapshot/inbox/envelope arrives (or the timeout expires); on wake-up returns `{changed:true, head}`, on timeout `{changed:false, head}`.
- The wake-up signal is broadcast via a per-user in-memory hub; the subscription is cleaned up when the connection closes.

`GET /api/v1/sync/state` — head, usage/quota, counters.

### 3.2 Payload schemas (encrypted JSON)

| Collection | Schema |
|---|---|
| `bookmarks` | `{deviceId, deviceName, ts, tree:{v:1, roots:[{slot, title, children:[{title,url}|{title,children}]}]}}` — full tree snapshot; union merge on conflict |
| `history` | `{deviceId, deviceName, ts, visits:[{url, title, visitTime}]}` — batch |
| `open_tabs` | `{deviceId, deviceName, ts, tabs:[{key,url,title,pinned,active,index,windowIndex,groupKey,groupTitle,groupColor,groupCollapsed}], groups:[...]}` |
| `live_tabs` | `{deviceId, deviceName, ts, mode:"off"|"all"|"pinned_grouped", tabs:[...], groups:[...]}` |
| `tab_groups` | `{deviceId, deviceName, ts, groups:[{key,title,color,collapsed,tabs:[{url,title,pinned}]}]}` |
| `sessions` | `{deviceId, deviceName, ts, kind:"current", windows:[{focused, tabs:[{url,title,pinned,groupTitle,groupColor,groupCollapsed}]}]}` |
| `extensions` | `{deviceId, deviceName, ts, extensions:[{id,name,shortName,version,enabled,description,installType,mayDisable,homepageUrl,updateUrl,optionsUrl,isSelf,type}]}` |
| `extension_settings` | `{extId, name, label, ts, deviceId, deviceName, dataB64}` (append-only; latest record wins) |
| `reading_list` | `{deviceId, deviceName, ts, entries:[{url,title,hasBeenRead,creationTime,lastUpdateTime}]}` |
| `settings` | `{deviceId, deviceName, ts, privacy:{"area.key":{value,levelOfControl}}, prefs:{...}}` |

**Apply rules (client):** If the collection preference is disabled, remote entries are not applied. For bookmarks, if there are pending local changes (`dirty`), the remote tree is union-merged; otherwise the remote tree is applied directly. When applying `settings`, `chrome.privacy` settings and `prefs` are merged.

### 3.3 Snapshots (versions / restore)

- `POST /api/v1/snapshots` `{collection, label, data}` → `{id, collection, label, deviceId, deviceName, size, createdAt}` (≤ 16 MB).
- `GET /api/v1/snapshots?collection=` → metadata list (newest first).
- `GET /api/v1/snapshots/{id}` → metadata + `data`.
- `DELETE /api/v1/snapshots/{id}`.
- Snapshot `data` is the payload encrypted with the same collection AAD (e.g. a `bookmarks` snapshot has the same schema as a `bookmarks` payload; a `sessions` snapshot contains `windows`).
- Client: manual versions + automatic backup on change every 10 minutes for `bookmarks/settings/reading_list/sessions`; the newest 30 versions per collection are kept.

### 3.4 Inbox (send tab)

- `POST /api/v1/inbox` `{to, kind, data, ttlSec}` — `kind` matches `[a-z][a-z0-9_]{1,31}` (e.g. `send_tab`), data ≤ 1 MB, default TTL 7 days (max 30 days). `data` is `{kind:"send_tab", v:1, url, title, sentAt}` encrypted with the `send_tab` collection AAD.
- `GET /api/v1/inbox` — unexpired items addressed to the current device.
- `DELETE /api/v1/inbox/{id}` — target device ack.

---

## 4. Extension distribution & auto-update

- The server signs CRX3 with `extension-key.pem` (RSA 2048) in the data directory. The extension ID is computed by mapping the hex nibbles of `sha256(SPKI public key)[:16]` to the letters `a-p`.
- `GET /ext/helium-syncer.crx`: `Cr24` + version 3 + header length + protobuf `CrxFileHeader` (`sha256_with_rsa` proof + `signed_header_data` = `SignedData{crx_id}`) + zip. `update_url: "<publicUrl>/ext/update.xml"` is added to `manifest.json` inside the zip.
- `GET /ext/update.xml`: Omaha `gupdate` XML (`appid`, `codebase`, `version`, `status="ok"`).
- `GET /ext/helium-syncer.zip`: zip for unpacked installation without injecting `update_url`.
- `GET /install`: installation page (bilingual English/Turkish; CRX/ZIP links, tweak commands, server/extension info).
- `GET /scripts/tweak.ps1`, `/scripts/tweak.sh`: while Helium is closed, backs up `Local State`, adds `extension-mime-request-handling@2` to `browser.enabled_labs_experiments`, opens `<publicUrl>/install`; `-Undo`/`--undo` restores the backup.

---

## 5. Error format

```json
{ "error": { "code": "invalid_invite", "message": "invite code already used" } }
```

Common codes: `bad_json`, `invalid_username`, `invalid_device`, `invalid_invite`, `invite_required`, `registration_closed`, `username_taken`, `invalid_credentials`, `rate_limited`, `unauthorized`, `device_revoked`, `device_not_found`, `invalid_collection`, `entry_too_large`, `quota_exceeded`, `snapshot_too_large`, `snapshot_not_found`, `not_found`, `unsupported_alg`, `invalid_envelope`, `db_error`, `internal_error`.
