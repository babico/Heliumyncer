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
  - **Extensions:** installed extensions and enabled/disabled state per device; missing extensions get a primary **Install** button (opens the direct CRX install URL and the Chromium install prompt), a **Store page** fallback link, and **Bulk install all missing** (one tab each, capped at 10). With the native helper, each local extension has **Back up settings** and there is **Back up all extensions' settings**.
  - **Extension Settings:** native helper status, pending applies on Helium exit, **Clear pending**, encrypted settings bundles (zip backups from the helper plus manual JSON/text bundles), **Restore to this device** for zip bundles, and download for all bundles.
  - **Reading List:** synced reading list entries and read state.
  - **Settings:** synced browser privacy settings (`chrome.privacy`) and local preferences, plus the **Browser profile settings (native helper)** panel (homepage, startup, download folder) when the helper is installed.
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

### Installing missing extensions

In **Extensions** → **Missing on this device**, click **Install** to open the direct Chrome Web Store CRX URL. With Helium's tweak flag (`extension-mime-request-handling@2`) Chromium shows the install prompt; if nothing happens, use the **Store page** link. **Bulk install all missing** opens one tab per missing extension (the first 10, with a hint) — one tab each. The missing list updates automatically when extensions are installed, enabled or removed.

### Extension settings backup and restore (native helper)

The tweak script installs the native messaging helper (`com.heliumyncer.helper`). When it is available, the Extension Settings section shows the helper version and any pending applies.

- **Back up settings** (per local extension in **Extensions**) exports that extension's `Local Extension Settings` as a zip via the helper, encrypts it and uploads it as a bundle (`format:'zip'`, `helper:true`). **Back up all extensions' settings** repeats this for every local extension, showing progress and per-extension errors (for example, an extension with no stored settings yet).
- In **Extension Settings** → **Synced settings bundles**, zip bundles (from the helper, or any bundle whose data starts with the zip signature) have **Restore to this device**. The bundle is uploaded to the helper's staging area and staged; it applies automatically when Helium exits. The UI shows: "Restore staged — it applies automatically when Helium closes; restart Helium to load restored settings." **Clear pending** removes queued restores/prefs.
- **Without the native helper** the dashboard shows a hint (run the tweak script again to install it). Manual bundle upload/download (JSON/text with a label) keeps working exactly as before; the **Restore to this device** button for zip bundles is disabled until the helper is available.

### Profile settings sync (native helper)

In **Settings** → **Browser profile settings (native helper)**, when the helper is available you can edit:

- Homepage URL and **Homepage is new tab**
- **Show Home button**
- **On startup** (restore last session / open specific pages / open new tab) and **Startup URLs** (one per line)
- **Download folder** and **Ask where to save each file**

**Reload** reads the current values back from the helper's `prefs.get`. **Save & sync** stages the values with the helper (applied when Helium exits) and pushes them in the encrypted `settings` collection as optional `profilePrefs`; other devices stage changed remote values through their own helper. When the helper is unavailable, the panel shows the hint "Run the tweak script again to install the native helper; then profile-level settings (homepage, startup, download folder) can be synced. chrome.privacy sync still works." — the existing `chrome.privacy` sync keeps working unchanged.

### Restoring from a version

**Versions** → pick a collection → choose a saved version → **Restore**. The snapshot is decrypted locally and applied; the current state is first backed up automatically.
