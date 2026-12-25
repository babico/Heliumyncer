# Installation

## Requirements

- Docker + Docker Compose (recommended), or Go 1.26+ for a local build.
- Helium / Chromium desktop 116+.
- Optional: a reverse proxy with TLS (Nginx Proxy Manager, Caddy, nginx) for HTTPS.

## Quick start (Docker, LAN)

```bash
git clone https://github.com/babico/Heliumyncer.git heliumyncer && cd heliumyncer
mkdir -p data && chown -R 1000:1000 data   # host bind mount; adjust UID/GID if needed
PUBLIC_URL=http://192.168.1.10:8799 docker compose up -d --build
docker compose logs helium-syncer          # prints the first invite code
```

- The server listens on `:8080` inside the container, published as `${PORT:-8799}:8080`.
- `./data` is bind-mounted to `/data` (no named volume). The container runs as `user: "${UID:-1000}:${GID:-1000}"`, so `./data` must be writable by that UID/GID. On Linux with another user: `sudo chown -R $(id -u):$(id -g) data` or `UID=$(id -u) GID=$(id -g) docker compose up -d`.
- Copy `.env.example` to `.env` and adjust the values instead of exporting variables each time.
- Health: `curl http://192.168.1.10:8799/healthz` → `ok`
- Info: `curl http://192.168.1.10:8799/api/v1/info`
- Install page: `http://192.168.1.10:8799/install`

### What the image contains

- `/helium-syncer` — the server (built with `-X heliumyncer/internal/server.Version=<VERSION>`).
- Embedded extension, tweak scripts and install page.
- `/helpers/heliumyncer-helper-<os>-<arch>[.exe]` for `windows`, `linux`, `darwin` × `amd64`, `arm64`, served by `GET /ext/helper/{target}`. The server reads them from `HELIUM_SYNCER_HELPERS_DIR` (default `/helpers`).

### Data & backup

`./data` contains:

- `helium-syncer.db` (+ `-wal`, `-shm` in WAL mode) — SQLite database.
- `extension-key.pem` — RSA 2048 key used to sign the CRX. It determines the extension ID and auto-update signature; if it is lost, the extension ID changes.

Backup: stop the container (`docker compose stop helium-syncer`), copy the whole `data/` folder (or at least the `.db`, `-wal`, `-shm` triple plus `extension-key.pem`), then start it again.

Migrating from an old named volume (`helium-syncer-data`):

```bash
docker compose stop helium-syncer
docker run --rm -v helium-syncer-data:/from -v "$PWD/data:/to" alpine:3.20 sh -c 'cp -a /from/. /to/ && chown -R 1000:1000 /to'
docker compose up -d --build
```

### First account & invites

On startup, if there are no accounts, the server creates a single-use invite valid for **24 hours** and prints it in the logs. Invites are stored hashed with a remaining-use count and optional expiry. Create more with the CLI:

```bash
docker exec helium-syncer /helium-syncer invite --uses 1 --ttl 168h --data /data
```

## CLI

```
helium-syncer [serve] [flags]             run the HTTP server (flags override HELIUM_SYNCER_* env)
helium-syncer invite [--uses N] [--ttl 168h] [--data DIR]
helium-syncer users [--data DIR]
helium-syncer devices <username> [--data DIR]
helium-syncer revoke <device-id> [--data DIR]
helium-syncer delete-user <username> [--data DIR]
helium-syncer version
```

- `invite` defaults: `--uses 1`, `--ttl 168h` (`0` = no expiry).
- `revoke` deletes the device, its tokens, inbox items and envelopes (it can be run while the server is up).
- `delete-user` removes the account and all of its data (entries, snapshots, devices, tokens, inbox, envelopes, invites unaffected).
- CLI commands open the same SQLite database through the same GORM models; they can be run while the server is running.

## Environment variables

All variables have CLI flag equivalents for `serve` (flags take precedence).

| Variable | CLI flag | Default | Description |
|---|---|---|---|
| `HELIUM_SYNCER_ADDR` | `--addr` | `127.0.0.1:8080` (Docker: `:8080`) | Listen address |
| `HELIUM_SYNCER_DATA` | `--data` | OS-specific (Docker: `/data`) | Data directory |
| `HELIUM_SYNCER_PUBLIC_URL` | `--public-url` | auto on localhost | Base URL devices use to reach the server |
| `HELIUM_SYNCER_INSECURE_HTTP` | `--insecure-http` | `false` | Allow plain HTTP beyond localhost (trusted LAN/Tailscale only) |
| `HELIUM_SYNCER_TRUST_PROXY` | `--trust-proxy` | `false` | Trust reverse-proxy headers (allows HTTPS public URL behind a proxy) |
| `HELIUM_SYNCER_REGISTRATION` | `--registration` | `invite` | `invite` · `open` · `closed` |
| `HELIUM_SYNCER_QUOTA_MB` | `--quota-mb` | `1024` | Per-account storage quota (entries + snapshots + inbox items) |
| `HELIUM_SYNCER_HISTORY_DAYS` | `--history-days` | `90` | Default history retention on the server (0 disables pruning) |
| `HELIUM_SYNCER_TLS_CERT` / `HELIUM_SYNCER_TLS_KEY` | `--tls-cert` / `--tls-key` | — | Direct HTTPS (must be set together) |
| `HELIUM_SYNCER_LOG_FILE` | `--log-file` | stderr | Optional log file |
| `HELIUM_SYNCER_HELPERS_DIR` | — | `/helpers` | Directory containing prebuilt native helper binaries |

Compose-level variables (used by `docker-compose.yml` / `.env`): `PORT` (default 8799), `PUBLIC_URL`, `INSECURE_HTTP`, `TRUST_PROXY`, `REGISTRATION`, `QUOTA_MB`, `HISTORY_DAYS`, `UID`, `GID`.

Config validation: `--public-url` must be a valid `http(s)` URL; an `http://` public URL beyond localhost requires `--insecure-http`; listening beyond localhost without TLS requires `--trust-proxy` or `--insecure-http`.

## HTTPS (reverse proxy: Nginx Proxy Manager or Caddy)

Both **Nginx Proxy Manager** and **Caddy** are supported. In both cases set the project `.env` (see [`.env.example`](../.env.example)):

```dotenv
PORT=8799
PUBLIC_URL=https://heliumyncer.example.com
INSECURE_HTTP=false
TRUST_PROXY=true
REGISTRATION=invite
```

then `docker compose up -d`. The extension's `update_url`, install page, tweak scripts and helper URLs automatically use the HTTPS public URL.

### Option A — Nginx Proxy Manager (existing proxy)

1. **Add Proxy Host:**
   - Domain: `heliumyncer.<your-domain>`
   - Scheme: `http`, Forward host: `<docker-host-ip>`, Forward port: `8799` (published host port)
   - Or, if NPM shares a Docker network with the container: attach both to that network and forward to `helium-syncer:8080` (container name + internal port).
   - Enable **Websockets Upgrade**
2. **SSL tab:** select your wildcard/domain Let's Encrypt certificate, enable **Force SSL**, **HTTP/2** and **HSTS**.
3. Run `docker compose up -d`.

### Option B — Caddy (automatic HTTPS in the same compose project)

`deploy/docker-compose.caddy.yml` + `deploy/Caddyfile` start Heliumyncer together with Caddy; Caddy obtains/renews Let's Encrypt certificates automatically (ports 80/443 must be reachable). Data lives in `../data` relative to `deploy/` (the project `data/` folder).

```bash
cd heliumyncer
SYNC_DOMAIN=heliumyncer.example.com PUBLIC_URL=https://heliumyncer.example.com \
  docker compose -f deploy/docker-compose.caddy.yml up -d --build
```

`deploy/Caddyfile`:

```caddyfile
{$SYNC_DOMAIN:sync.example.com} {
	encode zstd gzip
	reverse_proxy helium-syncer:8080
}
```

## Connecting Helium

1. **Close Helium completely** (all windows; on macOS Cmd+Q).
2. Run the tweak script (`-Undo`/`--undo` restores the `Local State` backup):
   - **Windows PowerShell:**
     ```powershell
     $env:HELIUM_SYNCER_SERVER='http://192.168.1.10:8799'; irm 'http://192.168.1.10:8799/scripts/tweak.ps1' | iex
     ```
   - **macOS / Linux:**
     ```sh
     curl -fsSL 'http://192.168.1.10:8799/scripts/tweak.sh' | sh -s -- --server 'http://192.168.1.10:8799'
     ```
3. The tweak opens Helium on `<server>/install`. Click **Install extension** → approve **Add extension**.
4. The extension dashboard opens: **Create account** with the invite code, username (3–32 chars `[a-z0-9_.-]`), password (min. 8 chars) and device name.
5. Repeat on other devices and **Sign in** with the same credentials (or pair via the hybrid PQ envelope on **Devices & PQ**).
6. After the first sync the extension updates itself from `<server>/ext/update.xml`.

### What the tweak changes

- Backup: first run copies `Local State` to `Local State.helium-syncer.bak`.
- Flag: replaces any `extension-mime-request-handling@*` entry in `browser.enabled_labs_experiments` with `extension-mime-request-handling@2`.
- Native helper install (non-fatal): downloads `/ext/helper/<os>-<arch>` from the server, writes `config.json` (Helium data dir), writes the native messaging manifest (`com.heliumyncer.helper`, allowed origin = server extension ID) and registers it (HKCU registry keys on Windows; candidate `NativeMessagingHosts` dirs on macOS/Linux). See [HELPER.md](HELPER.md).
- Opens `<publicUrl>/install` in Helium (escape with `-NoLaunch` / `--no-launch`).

Tweak environment variables: `HELIUM_SYNCER_SERVER`, `HELIUM_SYNCER_DATA_DIR` (override Helium user data dir), `HELIUM_SYNCER_NO_WAIT=1` (don't wait for Helium to close), `HELIUM_SYNCER_NO_HELPER=1` (skip helper install), `HELIUM_SYNCER_UNDO=1`, `HELIUM_SYNCER_ALLOW_HTTP=1` (allow plain HTTP to a non-private host).

### Manual install (without the tweak)

Download the zip via **Download unpacked ZIP** on the `/install` page, extract it, open `chrome://extensions`, enable Developer mode and choose **Load unpacked**. Auto-update for a non-store install and CRX installation prompts require the tweak flag.

## Native helper

Installed automatically by the tweak (or manually per [HELPER.md](HELPER.md)): `%LOCALAPPDATA%\Heliumyncer\helper.exe` on Windows, `~/Library/Application Support/Heliumyncer/helper` (binary downloaded to `~/.local/share/heliumyncer/helper`) on macOS, `~/.local/share/heliumyncer/helper` on Linux. It enables backup/restore of other extensions' storage and sync of profile-level settings (`Preferences`). Without the helper, everything else keeps working.

## HTTPS with a directly served TLS build (no proxy)

Set `HELIUM_SYNCER_TLS_CERT` + `HELIUM_SYNCER_TLS_KEY` and `PUBLIC_URL=https://<host>:<port>`; no `--trust-proxy`/`--insecure-http` needed.
