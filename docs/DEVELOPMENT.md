# Development & tests

## Prerequisites

- Go 1.26+ (see `go.mod`), Node.js 24+ (tests + PQ bundle), Docker (optional).
- No CGO is required: server and native helper are pure Go; the extension is vanilla ES modules (no build step except the vendored PQ bundle).

## Build & run

```bash
# Server (version injected via -ldflags)
go build -trimpath -ldflags "-s -w -X heliumyncer/internal/server.Version=0.2.0" -o bin/helium-syncer ./cmd/helium-syncer
./bin/helium-syncer serve --addr 127.0.0.1:8799 --data ./data --public-url http://127.0.0.1:8799 --insecure-http

# Native helper for the host OS
go build -o bin/heliumyncer-helper ./cmd/heliumyncer-helper
```

`make` targets:

- `make build` — build `bin/helium-syncer` (`VERSION ?= 0.2.0`).
- `make test` / `make vet` / `make fmt` — Go tests, vet, gofmt.
- `make run` — build and run on `127.0.0.1:8799` with `./data`.
- `make docker-build` / `make docker-up` / `make docker-down` — Docker image and compose lifecycle.
- `make extension-test` — JS crypto + bookmark tests.
- `make pq-vendor` — rebuild `extension/lib/pq.js` from `tools/pq-vendor`.

### Docker image

`Dockerfile` has two stages:

1. `golang:1.26-alpine` build stage: builds `/out/helium-syncer` (with `-X heliumyncer/internal/server.Version=${VERSION}`, `ARG VERSION=0.2.0`) and cross-compiles `heliumyncer-helper` for `windows-amd64`, `windows-arm64`, `linux-amd64`, `linux-arm64`, `darwin-amd64`, `darwin-arm64` into `/out/helpers/`.
2. `gcr.io/distroless/static-debian12:nonroot`: copies `/helium-syncer`, `/helpers`, creates `/data`, sets `HELIUM_SYNCER_DATA=/data` and `HELIUM_SYNCER_ADDR=:8080`, runs as nonroot. Compose overrides the user to `${UID:-1000}:${GID:-1000}` for the bind-mounted `./data`.

Embedding: `embed.go` embeds the whole `extension/` tree and `scripts/tweak.ps1|sh` into the binary; `internal/server/crx.go` embeds `web/install.html`. Helper binaries are served from `/helpers` (or `HELIUM_SYNCER_HELPERS_DIR`), not embedded in the server binary.

## Tests

### Go

```bash
go test ./...
go vet ./...
go build ./...
```

Test suites:

- `internal/server/server_test.go` — `TestInfoInstallCRX`, `TestRegisterLoginInviteAndDevices`, `TestRegistrationModes`, `TestSyncAppendChangesWatchQuota`, `TestSnapshotsInboxEnvelopesPQ`, `TestHybridPQRoundTripAndTamper`, `TestConfigValidation`, `TestHelperDownload`.
- `cmd/heliumyncer-helper/helper_test.go` — framing errors, ping/config/profile resolution, prefs mapping/defaults, staging/export/file chunking/watcher apply, watcher wait/lock behavior, zip-slip guard and empty zip.
- `cmd/pqcheck` — developer tool used for Go↔JS PQ envelope cross-checks.

### Extension JS

```bash
node extension/tests/crypto.test.mjs        # PBKDF2/HKDF, ADK wrap/unwrap, AES-GCM, hybrid PQ envelope
node extension/tests/bookmarks.test.mjs     # bookmark tree merge/count logic
node extension/tests/pq-crosscheck.mjs      # Go ↔ JS PQ envelope compatibility (ML-KEM-768 + X25519 + HKDF + AES-GCM)

# Integration against a real Go server:
go run ./cmd/helium-syncer serve --addr 127.0.0.1:8899 --data <tmp>/hs-it --registration open &
node extension/tests/server-integration.mjs http://127.0.0.1:8899
```

- Syntax checks for the extension bundles (esbuild is available through `tools/pq-vendor/node_modules/.bin/esbuild`):

```bash
for f in background.js options.js popup.js lib/native.js lib/i18n.js lib/collections.js lib/engine.js lib/extensions.js lib/util.js; do
  tools/pq-vendor/node_modules/.bin/esbuild extension/$f --bundle --format=esm --platform=browser --outfile=<tmp>/check.js
done
```

- i18n invariants: `extension/lib/i18n.js` must keep identical key sets and placeholder sets for `en` and `tr`, with no Turkish characters/words in `en`; all `t()` / `data-i18n` keys must exist. The `/install` page has its own EN/TR dictionaries (embedded in `internal/server/web/install.html`) with matching keys.

### Native helper manual test

Build the helper, set `HELIUMYNCER_CONFIG` to a temp `config.json` (`dataDir` pointing at a temp profile) and `HELIUMYNCER_STATE_DIR` to a temp state dir, then write framed JSON (`uint32` little-endian length + JSON) to stdin and read framed JSON from stdout. Example test sequence: `ping` → `prefs.get` → `prefs.stage` → `extsettings.list` → `extsettings.export` → `file.read` chunks → `file.write` chunks → `extsettings.stage` → `pending.list`; close the browser (or use a temp dir without a lockfile) and run `helper.exe watch --state <stateDir> --data <dataDir>` to verify staged application. See [HELPER.md](HELPER.md).

### CI

`.github/workflows/ci.yml` runs on `main` pushes and PRs: `go vet ./...`, `go test ./...`, `go build ./...`, `node extension/tests/crypto.test.mjs`, `node extension/tests/bookmarks.test.mjs`, `node extension/tests/pq-crosscheck.mjs`.

## PQ bundle

`extension/lib/pq.js` is a vendored esbuild bundle of `@noble/post-quantum/ml-kem` + `@noble/curves/ed25519` (x25519). Rebuild:

```bash
cd tools/pq-vendor && npm install
cd ../.. && make pq-vendor
```

## Version bump checklist

When releasing a new version, keep these in sync:

- `extension/manifest.json` (`version`)
- `extension/lib/util.js` (`VERSION`)
- `cmd/heliumyncer-helper` ping response version (if changed)
- `Dockerfile` (`ARG VERSION`), `docker-compose.yml` and `deploy/docker-compose.caddy.yml` build arg, `Makefile` (`VERSION`)
- README/docs screenshots or references that mention the version

## API summary

| Endpoint | Auth | Description |
|---|---|---|
| `GET /healthz`, `GET /api/v1/info` | — | Status; info reports service, version, protocol, registration mode, publicUrl, extensionId/version, PQ algorithms, feature list |
| `GET /api/v1/auth/salt?username=` | — | Salt for login |
| `POST /api/v1/auth/register` | invite (per mode) | Account + device + token |
| `POST /api/v1/auth/login` | — | Add/update device + token + `pwWrap` |
| `POST /api/v1/auth/logout`, `/api/v1/auth/change-password` | Bearer | Logout / change password (other tokens revoked) |
| `GET /api/v1/me` | Bearer | Profile, device, quota/usage and counters |
| `GET /api/v1/devices`, `DELETE /api/v1/devices/{id}` | Bearer | Device list (with PQ keys + fingerprint) / revoke |
| `POST/GET /api/v1/keys/envelopes`, `DELETE /api/v1/keys/envelopes/{id}` | Bearer | Hybrid PQ key envelopes |
| `POST /api/v1/sync/append` | Bearer | Append encrypted entries (1..500, ≤ 8 MB each) |
| `GET /api/v1/sync/changes?since=&limit=&collections=` | Bearer | Encrypted change stream |
| `GET /api/v1/sync/watch?since=&timeout=` | Bearer | Long-poll wake-up (≤ 60 s) |
| `GET /api/v1/sync/state` | Bearer | Head/usage/counters |
| `POST/GET /api/v1/snapshots`, `GET/DELETE /api/v1/snapshots/{id}` | Bearer | Encrypted versions (≤ 16 MB) |
| `POST/GET /api/v1/inbox`, `DELETE /api/v1/inbox/{id}` | Bearer | Encrypted per-device messages (`send_tab`) |
| `GET /ext/update.xml`, `/ext/helium-syncer.crx`, `/ext/helium-syncer.zip` | — | Extension distribution + auto-update |
| `GET /ext/helper/{target}` | — | Prebuilt native helper binaries |
| `GET /scripts/tweak.ps1`, `/scripts/tweak.sh`, `/install`, `/` | — | Tweak scripts, bilingual install page |

Full request/response contracts: [PROTOCOL.md](PROTOCOL.md).
