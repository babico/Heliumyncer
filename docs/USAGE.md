# Usage

This guide covers the extension dashboard and the main workflows after installation.

## Opening the UI

- Click the **Heliumyncer** toolbar icon for the quick popup (status, sync now, open dashboard).
- The full dashboard opens as an options tab (`Settings` → `Heliumyncer`, or from the popup). The UI is bilingual (English / Turkish); use the language selector at the bottom of the dashboard sidebar (saved in `chrome.storage.local`, applied immediately to the dashboard and popup). It has these sections:
  - **Overview:** connection status, last sync, local/remote counters, errors.
  - **Connection & Account:** server URL, register/sign in, change password, logout.
  - **Scope & Preferences:** enable/disable each synced collection (bookmarks, history, open tabs, live tabs, sessions, extensions, reading list, settings), history upload, auto-versioning, live mirror mode.
  - **History:** search the decrypted archive from all devices; backfill local browser history.
  - **Open Tabs & Live:** other devices' open tabs and live tab mirror windows; open a tab or send the active tab to a device.
  - **Sessions:** save a snapshot of the current windows/tab groups, browse other devices' latest session, restore any session with one click.
  - **Extensions:** installed extensions and enabled/disabled state per device; missing extensions get an **Install** button (opens Chrome Web Store).
  - **Extension Settings:** upload/download encrypted settings bundles for other extensions (JSON/text).
  - **Reading List:** synced reading list entries and read state.
  - **Settings:** synced browser privacy settings (`chrome.privacy`) and local preferences.
  - **Versions:** manual and automatic encrypted snapshots per collection; list, restore, delete.
  - **Devices & PQ:** device list, revoke devices, hybrid post-quantum key pairing (X25519 + ML-KEM-768) for a new device.
  - **About:** version, update URL, known limitations.

## Common workflows

### First account and adding a device

1. Server: `docker exec helium-syncer /helium-syncer invite --data /data`.
2. Device 1: register with the invite code, username, password, device name.
3. Device 2: install the extension (same steps), then **Sign in** with the same username/password. The password unwraps the Account Data Key automatically; data starts syncing right away.
4. Alternative key delivery: on a signed-in device open **Devices & PQ** → pair the new device with the hybrid PQ envelope.

### Sending a tab

Right-click a tab (or page) → **Send tab to device** → pick a target device. The target opens the tab and shows a notification.

### Live tab mirror

In **Open Tabs & Live**, choose the mirror mode:
- **All tabs** — every tab of the focused window is mirrored.
- **Pinned + grouped** — only pinned tabs and tab groups are mirrored.
- **Off** — no live mirror.

Other devices see the mirrored window in a separate window that stays in sync (open/close/navigate/pin/reorder/tab groups). Mirror windows are not published back.

### Sessions and restore

- **Sessions** → **Save current session** stores the open windows and tab groups.
- Other devices' latest sessions appear in the list; **Restore** opens them locally.
- Use **Versions** for per-collection snapshots (bookmarks, settings, reading list, sessions) with manual save and automatic backups.

### Extension settings

Because Chromium does not expose other extensions' storage, open **Extension Settings**, paste a settings JSON/text with a label, and upload it as an encrypted bundle. Other devices can preview/download the bundle.

### Restoring from a version

**Versions** → pick a collection → choose a saved version → **Restore**. The snapshot is decrypted locally and applied; the current state is first backed up automatically.
