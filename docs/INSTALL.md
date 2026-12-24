# Installation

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

### CLI

- Invite: `docker exec helium-syncer /helium-syncer invite --data /data`
- Users: `docker exec helium-syncer /helium-syncer users --data /data`
- Devices: `docker exec helium-syncer /helium-syncer devices <user> --data /data`
- Revoke device: `docker exec helium-syncer /helium-syncer revoke <device-id> --data /data`
- Delete user: `docker exec helium-syncer /helium-syncer delete-user <user> --data /data`

## Environment variables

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
| `HELIUM_SYNCER_HELPERS_DIR` | — | `/helpers` (Docker) | Prebuilt native helper binaries served at `/ext/helper/{target}` |

## HTTPS (reverse proxy: Nginx Proxy Manager or Caddy)

The server is meant to sit behind an HTTPS reverse proxy. Both **Nginx Proxy Manager** and **Caddy** are supported; pick whichever fits your setup. In both cases set the project `.env` (see [`.env.example`](../.env.example)):

```dotenv
PORT=8799
PUBLIC_URL=https://heliumyncer.example.com
INSECURE_HTTP=false
TRUST_PROXY=true
REGISTRATION=invite
```

then recreate the container. The extension's `update_url`, install page and scripts automatically use the HTTPS public URL.

### Option A — Nginx Proxy Manager (existing proxy)

1. **Add Proxy Host:**
   - Domain: `heliumyncer.<your-domain>`
   - Scheme: `http`, Forward host: `<docker-host-ip>`, Forward port: `8799` (published host port)
   - Or, if NPM shares a Docker network with the container: attach both to that network and forward to `helium-syncer:8080` (container name + internal port).
   - Enable **Websockets Upgrade**
2. **SSL tab:** select your wildcard/domain Let's Encrypt certificate, enable **Force SSL**, **HTTP/2** and **HSTS**.
3. Run `docker compose up -d`.

### Option B — Caddy (automatic HTTPS in the same compose project)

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

### Native helper (optional)

After enabling the flag, the tweak scripts also try to install the optional native messaging host `com.heliumyncer.helper` (non-fatal if the download or registration fails, e.g. on older servers):

- The binary is downloaded from `GET /ext/helper/<os>-<arch>` (`windows-amd64`, `windows-arm64`, `linux-amd64`, `linux-arm64`, `darwin-amd64`, `darwin-arm64`).
- **Windows**: `%LOCALAPPDATA%\Heliumyncer\helper.exe` + `config.json` + manifest, registered under `HKCU:\Software\{Google\Chrome,Chromium,Helium}\NativeMessagingHosts\com.heliumyncer.helper`.
- **macOS / Linux**: binary at `${XDG_DATA_HOME:-~/.local/share}/heliumyncer/helper` + `config.json` (`~/Library/Application Support/Heliumyncer/config.json` on macOS, next to the binary on Linux), with manifests in the candidate Chromium/Helium `NativeMessagingHosts` directories.
- The manifest allows only the server's extension ID. The tweak skips this step with `HELIUM_SYNCER_NO_HELPER=1`; `-Undo` / `--undo` restores `Local State` only and leaves the helper installed.

See [HELPER.md](HELPER.md) for the helper protocol, config/state layout and watcher behavior.

### Manual install (without the tweak)

Download the zip via the **Download unpacked ZIP** link on the `/install` page, extract it, then go to `chrome://extensions` → Developer mode → **Load unpacked**. Note: auto-update for a non-store install requires the tweak flag; the CRX path requires that flag as well.
