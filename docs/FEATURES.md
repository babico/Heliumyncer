# Features

Full feature list and known limitations for Heliumyncer.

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
| **ORM (GORM + SQLite)** | ✅ | All database access goes through **GORM** (`gorm.io/gorm`): 8 models, automatic schema via `AutoMigrate`, pure-Go SQLite driver (`github.com/glebarez/sqlite`, no CGO), WAL + single connection. Details: [DATABASE.md](DATABASE.md). |
| **Docker** | ✅ | Multi-stage `Dockerfile` (Go build → distroless nonroot), `docker-compose.yml`, **host bind mount (`./data:/data`)** — no named volume. |
| **Server-hosted extension** | ✅ | The extension is embedded in the server; `/ext/helium-syncer.crx` (CRX3, RSA-signed) + `/ext/helium-syncer.zip` + `/scripts/tweak.ps1` + `/scripts/tweak.sh` + `/install` page. |
| **Helium tweak + install page** | ✅ | With Helium closed, the tweak script adds the `extension-mime-request-handling@2` flag to `Local State` (backs it up, reversible) and opens the `/install` page. |
| **Auto-update** | ✅ | The server's `update_url` is written into the CRX manifest (`/ext/update.xml`, Omaha `gupdate` format). When the server is restarted with a new version, the extension updates from there (the CRX is signed with `extension-key.pem` in the data directory; the extension ID stays stable). |
| **Windows / macOS / Linux** | ✅ | The extension works on all desktop Chromium platforms; the tweak is served both as PowerShell (Windows) and POSIX shell (macOS/Linux). The server runs on Linux/macOS/Windows. |

## Out of scope / known limitations

- **Passwords/autofill and cookies**: not exposed by Chromium extension APIs; not synced.
- **History timestamps**: other devices' visits show their real timestamps in the archive; visits imported into the browser's own history (last 7 days) are recorded as "now".
- **Extension settings**: other extensions' internal `chrome.storage` data cannot be read directly; the upload/download settings bundle approach is used.
- **Settings**: limited to settings reachable through `chrome.privacy`.
- **Extension install**: the store page opens for missing extensions (automatic installation is blocked by Chromium).
- **Local secret key**: the ADK is stored in the clear in `chrome.storage.local` inside the browser profile; the profile disk is trusted (same as other Chromium extensions).
- **One account / profile**: one Heliumyncer account per browser profile.
- **Auto-update**: depends on Chromium's `update_url` check schedule; restarting the browser may be needed for an immediate update.
- **Mobile**: the extension targets desktop Chromium.
