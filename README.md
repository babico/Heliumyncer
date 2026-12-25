# Heliumyncer

**Self-hosted, end-to-end encrypted (E2EE), post-quantum ready sync for the Helium browser.**

Go server (GORM + SQLite) + Manifest V3 extension (English / Turkish) + optional native helper + Helium tweak scripts + Docker.

**Languages:** **English** | [Türkçe](README.tr.md)

![Heliumyncer options dashboard — personal details blurred](docs/images/ui-overview.png)

*Options dashboard (demo data; personal details blurred).*

## Features

- **Bookmarks** — portable tree sync with union merge (neither side is overwritten).
- **History** — encrypted searchable archive across devices; last 7 days imported into browser history.
- **Open tabs & send tab** — see other devices' tabs, open them remotely, send the active tab via popup, dashboard or context menu.
- **Live tab mirror & tab groups** — mirror the focused window in real time (all tabs, or pinned + grouped); groups, pins and order are preserved.
- **Sessions & versions** — current-window snapshots, named session versions, and manual/automatic encrypted snapshots per collection with restore.
- **Extensions** — installed list + enabled state per device, enable/disable toggle, one-click CRX install (store page fallback, bulk install) for missing extensions, and encrypted settings backup/restore via the native helper.
- **Reading list & settings** — bidirectional reading list sync, `chrome.privacy` sync, and profile settings (homepage, startup pages, download folder, save prompt) via the native helper.
- **E2EE, post-quantum ready** — AES-256-GCM data encryption; hybrid X25519 + ML-KEM-768 device key envelopes.
- **Server** — Go, GORM + SQLite, Docker, bind-mounted `./data`; serves the CRX3 extension, auto-update manifest, tweak scripts, bilingual install page and prebuilt native helpers.
- **English / Turkish UI** — extension auto-detects the browser language; switch language in the dashboard.
- **Windows / macOS / Linux** — PowerShell and POSIX shell tweak scripts; native helper binaries for all three platforms (amd64/arm64).

Full feature details and limitations: [docs/FEATURES.md](docs/FEATURES.md).

## Installation

```bash
git clone https://github.com/babico/Heliumyncer.git heliumyncer && cd heliumyncer
mkdir -p data && chown -R 1000:1000 data
PUBLIC_URL=http://192.168.1.10:8799 docker compose up -d --build
docker compose logs helium-syncer   # prints the first invite code
```

HTTPS (Nginx Proxy Manager or Caddy), environment variables, CLI, backups: [docs/INSTALL.md](docs/INSTALL.md).

## Usage

1. Close Helium completely and run the tweak script served by your server (or install the unpacked ZIP manually). The tweak enables Helium's CRX install flag and installs the optional native helper.
2. Open the `/install` page → **Install extension** → **Add extension**.
3. Create an account with the invite code, or sign in on your other devices.
4. Use the toolbar popup for quick actions and the dashboard for sync scope, history, tabs, sessions, extensions, extension settings, reading list, settings, versions, devices/PQ and language.

Step-by-step dashboard guide: [docs/USAGE.md](docs/USAGE.md).

## Contributing

Issues and PRs are welcome. Before opening a PR run `go test ./...`, `go vet ./...` and the JS tests in `extension/tests/`. Guidelines: [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md).

## Documentation

- [Features & limitations](docs/FEATURES.md)
- [Installation & HTTPS](docs/INSTALL.md)
- [Usage](docs/USAGE.md)
- [Native helper](docs/HELPER.md)
- [Architecture & security](docs/ARCHITECTURE.md)
- [Database & ORM (GORM)](docs/DATABASE.md)
- [Protocol](docs/PROTOCOL.md)
- [Development & API](docs/DEVELOPMENT.md)
- [Contributing](docs/CONTRIBUTING.md)

## License

**WTFPL v2** — Copyright (C) 2026 Müslüm Barış Korkmazer. Full text: [LICENSE](LICENSE).
