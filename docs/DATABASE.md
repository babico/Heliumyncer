# Database & ORM (GORM)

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
