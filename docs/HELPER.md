# Native helper

`heliumyncer-helper` is an optional local **native messaging host** (`com.heliumyncer.helper`) for the Heliumyncer extension. It lets the extension:

- read Helium profile `Preferences` (homepage, startup, download settings) and stage changes;
- export, upload and restore other extensions' `Local Extension Settings` directories;
- apply staged preferences and extension settings **after Helium exits**, using a detached watcher process.

The tweak scripts (`scripts/tweak.ps1` / `scripts/tweak.sh`) install it automatically and make it non-fatal when unavailable. The helper is a single Go binary using only the standard library (`CGO_ENABLED=0`), cross-compiled for Windows, macOS and Linux (amd64/arm64) and served by the Heliumyncer server.

## Install locations

| OS | Config dir | Helper binary | State dir (default) | Manifest |
|---|---|---|---|---|
| Windows | `%LOCALAPPDATA%\Heliumyncer` | `helper.exe` | `%LOCALAPPDATA%\Heliumyncer\state` | `com.heliumyncer.helper.json` |
| macOS | `~/Library/Application Support/Heliumyncer` | `~/Library/Application Support/Heliumyncer/helper` (the tweak script downloads it to `${XDG_DATA_HOME:-~/.local/share}/heliumyncer/helper`) | `~/Library/Application Support/Heliumyncer/state` | see candidate dirs below |
| Linux | `${XDG_DATA_HOME:-~/.local/share}/heliumyncer` | `helper` | `${XDG_DATA_HOME:-~/.local/share}/heliumyncer/state` | see candidate dirs below |

- **Windows registry**: the tweak registers the manifest path as the default value of all three keys (individual failures ignored):
  - `HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.heliumyncer.helper`
  - `HKCU:\Software\Chromium\NativeMessagingHosts\com.heliumyncer.helper`
  - `HKCU:\Software\Helium\NativeMessagingHosts\com.heliumyncer.helper`
- **macOS manifest dirs**: `~/Library/Application Support/{Google/Chrome,Chromium,Helium,imput/Helium}/NativeMessagingHosts/com.heliumyncer.helper.json`
- **Linux manifest dirs**: `~/.config/{google-chrome,chromium,helium,imput/Helium}/NativeMessagingHosts/com.heliumyncer.helper.json`

Manifest fields: `name` = `com.heliumyncer.helper`, `description`, absolute binary `path`, `type` = `stdio`, `allowed_origins` = `["chrome-extension://<extensionId>/"]` (the extension ID reported by the server's `/api/v1/info`, validated as `^[a-p]{32}$`).

The tweak skips helper installation when `HELIUM_SYNCER_NO_HELPER=1`. `-Undo` / `--undo` only restores `Local State`; the helper stays installed and can be removed manually.

## Configuration

`config.json` lives in the config dir above (or `HELIUMYNCER_CONFIG`):

```json
{"dataDir":"<Helium user data dir>","stateDir":"<optional; default above>"}
```

- `dataDir` is the Helium user data directory (the folder containing `Local State` and profile folders).
- If `config.json` is missing, the helper makes a best-effort guess:
  - Windows: `%LOCALAPPDATA%\imput\Helium\User Data`, then `%LOCALAPPDATA%\Helium\User Data` (prefer one containing `Local State`, else the first existing).
  - macOS: `~/Library/Application Support/Helium` (then `.../imput/Helium`).
  - Linux: `~/.config/helium`, then `~/.config/Helium`, `~/.config/imput/Helium` (prefer one containing `Local State`).
- Profile folder: `<dataDir>/Local State` → `profile.last_used` (fallback `Default`); profile path is `<dataDir>/<profile>`.
- Environment overrides (useful for tests): `HELIUMYNCER_CONFIG` (path to `config.json`) and `HELIUMYNCER_STATE_DIR` (state dir).

State directory layout:

```text
<stateDir>/
  snapshots/<extId>.zip     exported extension settings snapshots (file.read allowed)
  staging/<name>            upload staging area (file.read / file.write)
  pending/prefs.json        staged preference patch
  pending/ext-<extId>.zip   staged extension settings restore
  backup/<extId>-<timestamp>/  backup of replaced Local Extension Settings/<extId>
  watch.lock, watcher.log   watcher lock and detached watcher log
```

## Protocol

The helper is launched by Helium/Chromium as a native messaging host. Framing is a 4-byte **little-endian uint32 length** followed by a UTF-8 JSON payload, in both directions. Extra Chromium arguments (`chrome-extension://.../`, `--parent-window=...`) are ignored. Logs go to **stderr** only; stdout carries protocol frames exclusively.

Every response contains `"ok": true|false`. Errors look like:

```json
{"ok":false,"code":"bad_request","error":"..."}
```

Invalid JSON or an unknown action returns `code: "bad_request"`. Other codes used: `config_error`, `no_data_dir`, `not_found`, `prefs_read`, `io_error`, `watcher_error`, `internal_error`.

Extension IDs are validated as `^[a-p]{32}$`.

### Actions

| Action | Request | Response |
|---|---|---|
| `ping` | `{"action":"ping"}` | `{"ok":true,"version":"0.2.0","os":"windows\|darwin\|linux","arch":"...","dataDir":"...","profile":"Default","browserRunning":false,"pending":{"prefs":false,"extensions":[]}}` |
| `prefs.get` | `{"action":"prefs.get"}` | `{"ok":true,"prefs":{...}}` |
| `prefs.stage` | `{"action":"prefs.stage","prefs":{...partial...}}` | `{"ok":true,"staged":true}` — merges into `pending/prefs.json` and spawns the detached watcher |
| `extsettings.list` | `{"action":"extsettings.list"}` | `{"ok":true,"extensions":[{"id":"...","bytes":123,"files":4,"mtime":1700000000000}]}` for each subdirectory of `<profile>/Local Extension Settings` |
| `extsettings.export` | `{"action":"extsettings.export","id":"<32-char id>"}` | `{"ok":true,"id":"...","size":1234,"name":"<id>.zip"}`; zips `<profile>/Local Extension Settings/<id>` to `snapshots/<id>.zip`, skipping `LOCK` files; missing directory → error |
| `file.read` | `{"action":"file.read","path":"snapshots/<id>.zip"\|"staging/<id>.zip","offset":0,"length":524288}` | `{"ok":true,"base64":"...","size":1234,"eof":false}` |
| `file.write` | `{"action":"file.write","path":"staging/<id>.zip","offset":0,"base64":"..."}` | `{"ok":true,"size":1234}` |
| `extsettings.stage` | `{"action":"extsettings.stage","id":"<32-char id>"}` | `{"ok":true,"staged":true}` — requires `staging/<id>.zip`, moves it to `pending/ext-<id>.zip`, spawns the detached watcher |
| `pending.list` | `{"action":"pending.list"}` | `{"ok":true,"prefs":false,"extensions":["<id>"]}` |
| `pending.clear` | `{"action":"pending.clear"}` | `{"ok":true}` — deletes pending files |

`prefs` object shape (camelCase in the protocol, mapped from Chromium `Preferences`):

| Protocol key | `Preferences` key | Default / notes |
|---|---|---|
| `homepage` | `homepage` | `""` |
| `homepageIsNewTab` | `homepage_is_newtabpage` | `false` |
| `showHomeButton` | `browser.show_home_button` | `null` when absent in `Preferences` (skipped when applying a patch of `null`) |
| `restoreOnStartup` | `session.restore_on_startup` | `1` |
| `startupUrls` | `session.startup_urls` | `[]` |
| `downloadDir` | `download.default_directory` | `""` |
| `promptForDownload` | `download.prompt_for_download` | `false` |

`prefs.stage` accepts any subset of these keys; `null`/absent keys are left untouched. Staged patches merge over existing pending patches.

### File read/write rules

- `file.read` paths must be exactly two segments: `snapshots/<basename>` or `staging/<basename>`. `file.write` accepts only `staging/<basename>`. Basenames must match `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$` and must not contain `..`; backslashes, extra slashes and other directories are rejected.
- `file.read`: `length` is 0–524288 (larger values return `bad_request`); `size` is the total file size; `eof` is true when the returned chunk reaches the end; reading past EOF returns empty data with `eof: true`.
- `file.write`: `offset: 0` creates/truncates the file; `offset > 0` writes at the offset (the file must already exist). Response `size` is the resulting file size.

## Watcher

`prefs.stage` and `extsettings.stage` spawn a detached copy of the helper:

```text
<self> watch --state <stateDir> --data <dataDir>
```

- Windows: `DETACHED_PROCESS | CREATE_NO_WINDOW` (hidden, no console).
- macOS/Linux: `Setsid` (new session).
- An exclusive lock on `<stateDir>/watch.lock` ensures only one watcher applies changes; a second watcher exits quietly.
- When spawned detached, stderr goes to `<stateDir>/watcher.log`.

The watcher polls about once per second and checks whether Helium is running:

- **Windows**: if `<dataDir>/lockfile` exists, it tries an exclusive open (`CreateFile` with share mode 0). Failure means the browser is running; success is closed and treated as not running. A present `<dataDir>/SingletonLock` is also treated as running.
- **macOS/Linux**: `<dataDir>/SingletonLock` (lstat) or `<dataDir>/lockfile` present means running.

When Helium is **not** running the watcher applies pending changes:

1. **Preferences**: reads `<profile>/Preferences`, merges the pending patch fields into the existing JSON (preserving unknown keys and file mode), and writes atomically via temp file + rename. Then removes `pending/prefs.json`.
2. **Extensions** (for each `pending/ext-<id>.zip`): extracts the zip into a temporary sibling directory (zip-slip guarded: absolute paths, `..` segments and colon/backslash tricks are skipped), backs up an existing `<profile>/Local Extension Settings/<id>` to `<stateDir>/backup/<id>-<timestamp>/`, replaces the live directory, and removes the pending zip. An empty zip creates an empty directory.

When no pending changes remain the watcher exits. After ~12 hours it exits anyway, leaving pending changes in place for the next watcher run.

## Server endpoint

`GET /ext/helper/{target}` serves prebuilt helper binaries from the helpers directory (`HELIUM_SYNCER_HELPERS_DIR`, default `/helpers`; the Docker image populates `/helpers`):

- Allowed targets: `windows-amd64`, `windows-arm64`, `linux-amd64`, `linux-arm64`, `darwin-amd64`, `darwin-arm64`.
- Filenames: `heliumyncer-helper-<target>`, plus `.exe` for `windows-*`.
- Response: `Content-Type: application/octet-stream`, `Content-Disposition: attachment; filename="..."`, supports range requests via `http.ServeContent`.
- Unknown target or missing file: `404` with `{"error":{"code":"helper_not_found","message":"..."}}`.

## Build and test

```bash
# host build for the current OS
go build ./cmd/heliumyncer-helper

# cross-compile examples (CGO-free)
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o helper.exe ./cmd/heliumyncer-helper
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o heliumyncer-helper-linux-amd64 ./cmd/heliumyncer-helper

# unit tests
go test ./cmd/heliumyncer-helper ./internal/server -run 'Helper|Prefs|Stage|Watcher|Zip|Ping|Profile|HandleMessage'
```

To exercise the host manually, write framed JSON to stdin and read framed JSON from stdout, e.g. from PowerShell/Node with a 4-byte little-endian length prefix. Use `HELIUMYNCER_CONFIG` and `HELIUMYNCER_STATE_DIR` to point a test at temporary folders.

## Security notes

- The helper only reads/writes inside the configured Helium data dir and state dir; extension IDs and state file names are strictly validated.
- The manifest restricts native messaging to the single server-issued extension ID.
- Registry entries are per-user (`HKCU`); macOS/Linux manifests live in the user's home directory.
- Replaced extension settings are backed up under `<stateDir>/backup/` before restore.
