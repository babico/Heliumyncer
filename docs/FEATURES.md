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
| **Extension install** | ✅ | Extensions missing on this device (but installed elsewhere) are listed with a primary **Install** button that opens the direct Chrome Web Store CRX URL (`clients2.google.com/service/update2/crx`, using the local Chrome/Helium major version from the user agent); Helium's tweak flag (`extension-mime-request-handling@2`) makes Chrome show the install prompt. A secondary **Store page** link is the fallback, and **Bulk install all missing** opens one tab per missing extension (capped at 10, with a hint). The list refreshes when extensions are installed/enabled (`chrome.management` events). (Chromium extensions cannot silently install other extensions.) |
| **Extension settings** | ✅ | Heliumyncer syncs its own settings automatically. With the **native helper** (`com.heliumyncer.helper`, installed by the tweak script), each local extension's `Local Extension Settings` are exported as a zip, encrypted and uploaded as a zip bundle (`format:'zip'`, `helper:true`); bundle metadata (name, label, timestamp, device, format) travels in the encrypted `extension_settings` collection. Restores are uploaded to the helper's staging area and applied automatically when Helium exits; pending restores can be listed and cleared. Without the helper, manual **encrypted settings bundles** (JSON/text upload/download) remain available as a fallback. |
| **Reading list** | ✅ | `chrome.readingList` entries (URL, title, read state) are synced bidirectionally. The feature is disabled when the API is unavailable. |
| **Settings** | ✅ | Supported browser privacy settings reachable through `chrome.privacy` (network/services/websites) plus Heliumyncer preferences are always synced. With the **native helper**, profile-level settings are also read and staged: homepage URL, homepage-is-new-tab, show Home button, startup mode (restore last session / open specific pages / new tab), startup URLs, download folder and ask-where-to-save. **Save & sync** stages the prefs locally (applied when Helium exits) and publishes them as optional `profilePrefs` in the encrypted `settings` collection; other devices apply changed remote `profilePrefs` through their helper. Without the helper, `chrome.privacy` sync still works and the profile panel shows an install hint. |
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
- **Extension settings**: other extensions' internal `chrome.storage` data cannot be read directly by the extension. Automatic zip backup/restore requires the native helper (installed by the tweak script); staged restores/preferences apply when Helium exits, not while it is running. Without the helper, manual encrypted JSON/text bundle upload/download still works.
- **Settings**: without the native helper, limited to settings reachable through `chrome.privacy`; profile-level settings (homepage, startup, download folder) require the native helper and are applied on the next Helium exit.
- **Extension install**: direct CRX install shows the Chromium install prompt only when Helium's tweak flag (`extension-mime-request-handling@2`) is present; otherwise use the Store page link. Automatic/silent installation is blocked by Chromium, and bulk install opens at most 10 tabs per click.
- **Local secret key**: the ADK is stored in the clear in `chrome.storage.local` inside the browser profile; the profile disk is trusted (same as other Chromium extensions).
- **One account / profile**: one Heliumyncer account per browser profile.
- **Auto-update**: depends on Chromium's `update_url` check schedule; restarting the browser may be needed for an immediate update.
- **Mobile**: the extension targets desktop Chromium.
