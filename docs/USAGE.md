# Usage

Guide to the Heliumyncer extension UI (v0.2.0). The interface is available in **English** and **Turkish**.

## Language

- Default: detected from the browser UI language (`tr*` → Turkish, otherwise English). The choice is stored in `chrome.storage.local` under `hs.lang`.
- Change it any time from the language selector at the bottom of the dashboard sidebar (**English** / **Türkçe**). The dashboard, popup, notifications and context menu re-render immediately; the popup also reacts to changes while open.
- The server `/install` page has its own EN/TR toggle (`localStorage` key `heliumyncer.lang`) and auto-detects `navigator.language`.
- Server logs and API error messages are English; the extension maps common server error codes to the active language.

## Opening the UI

- **Toolbar popup:** status dot, connection state, last sync, **Sync now**, **Pause/Resume**, **Settings**, live tab mirror toggle + mode (`All tabs` / `Pinned + grouped tabs only`), **Send tab** device list, other devices' open tabs, links to all settings and history search.
- **Dashboard** (`options.html`, opens in a tab): 13 sections:
  1. **Overview** — connection status, last sync, local/remote counters, errors, quick actions (**Sync now**, **Pause**, **Refresh**, quick links).
  2. **Connection & Account** — server URL + server info check, register (invite code, username, password, device name), sign in, change password, sign out.
  3. **Scope & Preferences** — collection toggles (`bookmarks`, `history`, `openTabs`, `sendTab`, `liveTabs`, `tabGroups`, `sessions`, `extensions`, `extensionSettings`, `readingList`, `settings`, `versions`) and live mirror mode (`all` / `pinned_grouped`). Disabled collections are neither pushed nor applied.
  4. **History** — search the decrypted archive from all devices; backfill local browser history (7 or 90 days); clear the cached local archive.
  5. **Open Tabs & Live** — other devices' open tab snapshots (open a tab with one click) and live mirror windows; send the active tab to a device.
  6. **Sessions** — save the current windows/tab groups as a session snapshot; list other devices' latest sessions; restore any saved session version with one click.
  7. **Extensions** — local extensions (enable/disable), remote extension lists, missing extensions on this device with **Install** / **Store page** / **Bulk install**, helper status, per-extension **Back up settings** and **Back up all extensions' settings**.
  8. **Extension Settings** — manual encrypted bundle upload/download (JSON/text), helper-backed bundles with **Restore to this device**, pending restores and **Clear pending**.
  9. **Reading List** — synced reading list entries and read state.
  10. **Settings** — preview/publish `chrome.privacy` settings; native-helper panel **Browser profile settings** (homepage, homepage is new tab, show home button, startup mode, startup URLs, download folder, ask where to save files) with **Save & sync** and **Reload**.
  11. **Versions** — manual version save per collection, automatic snapshots, list, restore, delete.
  12. **Devices & PQ** — device list with last seen, revoke, own hybrid PQ public keys + fingerprint, **PQ Pair** for another device.
  13. **About** — version, update URL, known limitations.

## First account and adding a device

1. On the server: `docker exec helium-syncer /helium-syncer invite --data /data` (on first boot with no accounts, an invite is printed in the logs).
2. Device 1: open **Connection & Account**, enter the server URL, **Create account** with the invite code, username (3–32 chars `[a-z0-9_.-]`), password (min. 8 chars) and device name.
3. Device 2: install the extension, open **Connection & Account**, enter the same server URL, **Sign in** with the same username/password. The password unwraps the Account Data Key (ADK) from the server; the first sync pulls existing data and publishes this device's data.
4. Alternative key delivery: on a signed-in device open **Devices & PQ** → **PQ Pair** next to another device. A hybrid X25519 + ML-KEM-768 envelope carrying the ADK is stored for that device; when the target signs in, it verifies the envelope against its ADK and marks the device paired.

## Sending a tab

- Popup: pick a device in **Send tab** → the active tab is sent.
- Right-click a page → **Heliumyncer: send this tab to another device** → pick the first other device (context-menu flow).
- Dashboard: **Open Tabs & Live** → send active tab to a device.
- The recipient opens the tab, shows a notification, and acknowledges the inbox item. Inbox items expire after 7 days. Requires the `sendTab` preference on both sides (sender checks `sendTab`, receiver checks `sendTab` before opening).

## Live tab mirror

In **Scope & Preferences** or the popup:
- **Off** — no live mirror.
- **All tabs** — syncable tabs (`http`, `https`, `file`) of the focused window, excluding `chrome-extension://` pages.
- **Pinned + grouped tabs only** — only pinned tabs and tabs inside tab groups.

Publishing is debounced (~350 ms) and skipped when the payload is unchanged. Other devices with `liveTabs` enabled reconcile a separate mirror window per device (not focused, excluded from capture/publishing): open/close/navigate, pin, reorder and tab groups. Disabling `liveTabs` closes mirrors.

## Sessions and restore

- **Sessions → Save current session** captures normal windows (mirror windows excluded) with their tabs, pinned state and tab-group metadata (`title`, `color`, `collapsed`), stored in the `sessions` collection.
- Other devices' latest sessions appear in the list; **Restore** recreates up to 20 windows with `http`/`https` tabs, pinned tabs and tab groups.
- Saved session versions (manual or automatic) can be restored from **Sessions** or **Versions**.

## Extensions

- The **Extensions** section shows local extensions (`chrome.management`, excluding themes/apps) with enable/disable toggles and remote devices' lists.
- Missing extensions (installed on a remote device, not locally) show:
  - **Install** — opens the Chrome Web Store CRX endpoint with your browser major version (`prodversion`). With the tweak flag (`extension-mime-request-handling@2`) Helium opens its install prompt; approve **Add extension**.
  - **Store page** — opens `chromewebstore.google.com/detail/<id>` as fallback.
  - **Bulk install all missing** — opens CRX URLs for up to 10 missing extensions.
- The list refreshes automatically on install/uninstall/enable/disable events.
- If the helper is available, each local extension also gets **Back up settings**:
  1. The helper zips `Local Extension Settings/<id>` into `snapshots/<id>.zip`.
  2. The dashboard reads the zip in chunks (up to ~6 MB), encrypts it as an `extension_settings` bundle (`format:"zip"`, `helper:true`) and uploads it.
  3. On another device, **Extension Settings** shows the bundle; **Restore to this device** writes it to `staging/<id>.zip`, stages it via the helper, and the watcher replaces `Local Extension Settings/<id>` **after Helium exits** (old folder backed up under `<stateDir>/backup/`). Restart Helium to load the restored settings.
- Manual bundles (JSON/text or base64) can still be uploaded in **Extension Settings** with a label; other devices can preview/download them (zip bundles download as `.zip`).
- Pending restores are listed in **Extension Settings**; **Clear pending** removes them. Bundles larger than the server's 8 MB entry limit are rejected with an error.

## Settings

- **`chrome.privacy`:** **Settings** previews supported privacy settings (`network.*`, `services.*`, `websites.*`) and **Publish privacy settings now** syncs them; remote values are applied with `chrome.privacy`.
- **Heliumyncer preferences** (`Scope & Preferences`) are part of the `settings` payload.
- **Browser profile settings (native helper):** requires the helper. Shows homepage, homepage is new tab, show home button, startup mode (restore last session / open specific pages / open new tab), startup URLs (one per line), download folder, and prompt for download. **Save & sync** stages the values locally via the helper and stores them so the next `settings` push includes `profilePrefs`; remote `profilePrefs` are staged automatically when the JSON changes. Staged values are applied to `<profile>/Preferences` by the watcher **after Helium exits**; restart Helium to see them.
- Without the helper: `chrome.privacy` and Heliumyncer preferences still sync; the profile settings panel shows a hint to re-run the tweak script.

## Versions

- **Versions** lets you pick a collection, write a label and **Save version** (manual encrypted snapshot).
- Automatic snapshots are created for `bookmarks`, `settings`, `reading_list`, `sessions` when the payload hash changed and at least 10 minutes passed since the last auto snapshot; the client keeps the newest 30 snapshots per collection (manual saves also prune beyond 30).
- **Restore** decrypts the snapshot and applies it; for `bookmarks`, `settings`, `reading_list`, `tab_groups`, `open_tabs` the restored state is pushed back to the sync log. **Delete** removes a snapshot.

## History

- New visits are queued and uploaded automatically in encrypted batches; the server keeps history entries according to `historyDays` (default 90).
- **History** searches the local archive (all devices' visits with real timestamps, capped at 80,000 entries in local storage) and lets you backfill local browser history (7 or 90 days).
- Remote visits newer than 7 days are also added to the browser history (recorded as "now").

## Native helper

The helper is required for profile-level settings and for other-extensions storage backup/restore. Check its status in the **Extensions**, **Extension Settings** and **Settings** sections. If it is missing, re-run the tweak script (or install it manually; see [HELPER.md](HELPER.md)). Pending helper changes always apply **after Helium closes**; restart Helium afterwards. See [HELPER.md](HELPER.md) for protocol, paths and limits.

## Sync behavior notes

- Local changes are debounced per collection (e.g. bookmarks 1.6 s, history 1.5 s, open tabs/tab groups 2.5 s, live tabs 350 ms, sessions 4 s, extensions 1.8 s) and pushed in batches.
- A 1-minute `chrome.alarms` alarm runs a fallback sync (settings change check, watch restart, sync). While connected, a long-poll watch (`/api/v1/sync/watch`, 20 s timeout) wakes the client on remote changes with exponential backoff (1.5 s → 15 s).
- The client pulls changes after pushing, retries dirty collections, processes inbox (`send_tab`) and PQ envelopes, and advances `lastSeq`. If the server's head is lower than `lastSeq` (server data reset), the cursor resets to 0.
- Changing the server URL or account signs you out; one account per browser profile.
