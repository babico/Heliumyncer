# Database & ORM (GORM)

The server performs all database access through **GORM** (`gorm.io/gorm`). The driver is pure-Go SQLite (`github.com/glebarez/sqlite`): no CGO, so it runs in the distroless static image. `OpenDB()` in `internal/server/models.go` opens the database and runs `AutoMigrate` for all models on startup.

## Models

| Model | Table | Fields / contents |
|---|---|---|
| `User` | `users` | `id` (UUID), `username` (unique), `salt` (base64 16 B), `auth_hash` (hex SHA-256 of the client auth key), `pw_wrap` (JSON: AES-256-GCM wrapped ADK), `quota_bytes`, `history_days`, `used_bytes`, `created_at` |
| `Invite` | `invites` | `code_hash` (PK, SHA-256 of normalized code), `uses_left`, `expires_at` (nullable), `created_at` |
| `Token` | `tokens` | `hash` (PK, SHA-256 of bearer token), `user_id`, `device_id`, `created_at`, `last_seen_at` |
| `Device` | `devices` | `id` (UUID), `user_id`, `name`, `platform`, `x25519_pub` (base64 32 B), `mlkem_pub` (base64 1184 B ML-KEM-768 encapsulation key), `created_at`, `last_seen_at` |
| `Entry` | `entries` | `seq` (uint64 auto-increment PK), `user_id` (indexed with `seq`), `collection`, `device_id`, `data` (base64 `nonce || ciphertext+tag`), `client_ts`, `size` (decoded bytes), `created_at` |
| `Snapshot` | `snapshots` | `id` (UUID), `user_id` + `collection` (composite index), `label`, `device_id`, `data` (encrypted), `size`, `created_at` |
| `InboxItem` | `inbox_items` | `id` (UUID), `user_id` + `to_device` (index), `from_device`, `kind`, `data` (encrypted), `size`, `created_at`, `expires_at` |
| `Envelope` | `envelopes` | `id` (UUID), `user_id` + `to_device` (index), `from_device`, `alg` (`hybrid-x25519-mlkem768-aes256gcm`), `eph_pub` (32 B b64), `mlkem_ciphertext` (1088 B b64), `nonce` (12 B b64), `wrapped_key` (AES-256-GCM ADK), `created_at` |

## Connection settings

- Single connection: `SetMaxOpenConns(1)`, `SetMaxIdleConns(1)`.
- Pragmas: `PRAGMA journal_mode = WAL`, `PRAGMA busy_timeout = 5000`, `PRAGMA foreign_keys = ON`.
- GORM logger is set to silent; errors are returned/handled in the server.

## Data files

- `./data/helium-syncer.db` (host bind mount `./data:/data` in Docker).
- In WAL mode, `helium-syncer.db-wal` and `helium-syncer.db-shm` live next to it.
- `./data/extension-key.pem` — RSA 2048 key for CRX signing (not in the DB).

**Backup:** stop the container (`docker compose stop helium-syncer`) and copy the whole `data/` folder; at minimum take the `.db`, `-wal`, `-shm` triple together. Back up `extension-key.pem` too — losing it changes the extension ID and auto-update signature.

## Quota & deletion semantics

- `used_bytes` tracks the decoded size of `entries` + `snapshots` + `inbox_items` for the user. Appends, snapshot creation and inbox creation check the quota and return `413 quota_exceeded` if exceeded.
- Deleting inbox items/snapshots and pruning history entries decrements `used_bytes` (clamped at 0).
- Device revoke (`DELETE /api/v1/devices/{id}` or `helium-syncer revoke <device-id>`): deletes the device, its tokens, inbox items addressed to it, and envelopes addressed to it.
- Account delete (`helium-syncer delete-user <username>`): deletes tokens, devices, entries, snapshots, inbox items, envelopes and the user row in one transaction.
- Hourly maintenance deletes expired invites and inbox items, and history entries older than the user's `history_days` (if > 0), adjusting `used_bytes`.

## CLI

`invite`, `users`, `devices`, `revoke`, `delete-user` use the same GORM models in `internal/server` and can be run while the server is up (`--data DIR` selects the data directory).
