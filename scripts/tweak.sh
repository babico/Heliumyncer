#!/bin/sh
# Heliumyncer tweak for macOS and Linux.
#
# Enables Helium's own flag "extension-mime-request-handling" (Always prompt
# for install) so Helium can install the Heliumyncer extension from your own
# server, then opens the server's install page. It changes only Local State
# while Helium is completely closed and keeps a one-time backup.
#
# Usage:
#   curl -fsSL http://HOST:PORT/scripts/tweak.sh | sh -s -- --server http://HOST:PORT
#   sh tweak.sh --server http://HOST:PORT
#   sh tweak.sh --undo
#
# Environment:
#   HELIUM_SYNCER_SERVER    server base URL (asked for if missing)
#   HELIUM_SYNCER_DATA_DIR  Helium user data directory (auto-detected if unset)
#   HELIUM_SYNCER_UNDO=1    restore Local State from the backup
#   HELIUM_SYNCER_ALLOW_HTTP=1 allow plain http to a non-private host
#   HELIUM_SYNCER_NO_HELPER=1 skip native helper installation
#
# --undo restores Local State from the backup only; the native helper (if
# installed) stays registered and can be removed manually.

set -eu

SERVER="${HELIUM_SYNCER_SERVER:-}"
UNDO=0
NO_LAUNCH=0
while [ $# -gt 0 ]; do
  case "$1" in
    --server) SERVER="${2:-}"; shift 2 ;;
    --server=*) SERVER="${1#*=}"; shift ;;
    --undo) UNDO=1; shift ;;
    --no-launch) NO_LAUNCH=1; shift ;;
    -h|--help) sed -n '2,24p' "$0" 2>/dev/null || true; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
[ "${HELIUM_SYNCER_UNDO:-0}" = "1" ] && UNDO=1

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

find_data_dir() {
  if [ -n "${HELIUM_SYNCER_DATA_DIR:-}" ]; then
    [ -d "$HELIUM_SYNCER_DATA_DIR" ] || die "HELIUM_SYNCER_DATA_DIR does not exist: $HELIUM_SYNCER_DATA_DIR"
    printf '%s' "$HELIUM_SYNCER_DATA_DIR"
    return
  fi
  for c in \
    "${XDG_CONFIG_HOME:-$HOME/.config}/imput/Helium" \
    "$HOME/.config/imput/Helium" \
    "$HOME/.config/Helium" \
    "$HOME/.config/helium" \
    "$HOME/Library/Application Support/imput/Helium" \
    "$HOME/Library/Application Support/Helium" \
    "$HOME/Library/Application Support/helium"; do
    if [ -f "$c/Local State" ]; then printf '%s' "$c"; return; fi
  done
  for c in \
    "${XDG_CONFIG_HOME:-$HOME/.config}/imput/Helium" \
    "$HOME/.config/imput/Helium" \
    "$HOME/.config/Helium" \
    "$HOME/.config/helium" \
    "$HOME/Library/Application Support/imput/Helium" \
    "$HOME/Library/Application Support/Helium"; do
    if [ -d "$c" ]; then printf '%s' "$c"; return; fi
  done
  die "Helium user data folder not found. Set HELIUM_SYNCER_DATA_DIR."
}

helium_running() {
  if command -v pgrep >/dev/null 2>&1; then
    pgrep -f 'imput/Helium|Helium\.app/Contents/MacOS' >/dev/null 2>&1 || pgrep -x helium >/dev/null 2>&1
  else
    return 1
  fi
}

wait_closed() {
  if [ "${HELIUM_SYNCER_NO_WAIT:-0}" = "1" ]; then return; fi
  if helium_running; then
    printf 'Helium is running. Quit Helium completely, then press Enter...\n'
    while helium_running; do
      IFS= read -r _ || true
    done
  fi
}

install_native_helper() {
  if [ "${HELIUM_SYNCER_NO_HELPER:-0}" = "1" ]; then
    printf 'Native helper skipped (HELIUM_SYNCER_NO_HELPER=1)\n'
    return 0
  fi
  helper_os="$(uname -s)"
  case "$helper_os" in
    Linux*) helper_os=linux ;;
    Darwin*) helper_os=darwin ;;
    *) printf 'Native helper not installed (optional): unsupported OS %s\n' "$helper_os"; return 0 ;;
  esac
  helper_arch="$(uname -m)"
  case "$helper_arch" in
    x86_64|amd64) helper_arch=amd64 ;;
    aarch64|arm64) helper_arch=arm64 ;;
    *) printf 'Native helper not installed (optional): unsupported architecture %s\n' "$helper_arch"; return 0 ;;
  esac
  helper_target="$helper_os-$helper_arch"
  helper_data_home="${XDG_DATA_HOME:-$HOME/.local/share}"
  helper_dir="$helper_data_home/heliumyncer"
  helper_bin="$helper_dir/helper"
  if ! mkdir -p "$helper_dir" 2>/dev/null; then
    printf 'Native helper not installed (optional): cannot create %s\n' "$helper_dir"
    return 0
  fi
  helper_tmp="$helper_dir/helper.download"
  if ! curl -fsS --max-time 60 "$SERVER/ext/helper/$helper_target" -o "$helper_tmp" 2>/dev/null; then
    printf 'Native helper not installed (optional): download failed (%s)\n' "$helper_target"
    return 0
  fi
  if [ ! -s "$helper_tmp" ]; then
    printf 'Native helper not installed (optional): downloaded helper was empty\n'
    return 0
  fi
  if ! chmod +x "$helper_tmp" 2>/dev/null; then
    printf 'Native helper not installed (optional): could not mark helper executable\n'
    return 0
  fi
  if ! mv -f "$helper_tmp" "$helper_bin" 2>/dev/null; then
    printf 'Native helper not installed (optional): could not move helper into place\n'
    return 0
  fi
  helper_ext_id="$(printf '%s' "$INFO" | python3 -c 'import json,sys
try:
    print(json.load(sys.stdin).get("extensionId", ""))
except Exception:
    print("")' 2>/dev/null || true)"
  case "$helper_ext_id" in
    ''|*[!a-p]*) printf 'Native helper not installed (optional): invalid extension id\n'; return 0 ;;
  esac
  if [ "${#helper_ext_id}" -ne 32 ]; then
    printf 'Native helper not installed (optional): invalid extension id\n'
    return 0
  fi
  if [ "$helper_os" = "darwin" ]; then
    helper_cfg_dir="$HOME/Library/Application Support/Heliumyncer"
  else
    helper_cfg_dir="$helper_dir"
  fi
  helper_state_dir="$helper_cfg_dir/state"
  if ! python3 - "$helper_bin" "$helper_cfg_dir" "$helper_state_dir" "$DATA_DIR" "$helper_ext_id" "$helper_os" "$HOME" <<'PY'
import json, os, sys
helper_bin, cfg_dir, state_dir, data_dir, ext_id, os_name, home = sys.argv[1:8]
os.makedirs(cfg_dir, exist_ok=True)
cfg = {"dataDir": data_dir, "stateDir": state_dir}
with open(os.path.join(cfg_dir, "config.json"), "w", encoding="utf-8") as fh:
    json.dump(cfg, fh, ensure_ascii=False, separators=(",", ":"))
manifest = {
    "name": "com.heliumyncer.helper",
    "description": "Heliumyncer local native helper",
    "path": os.path.abspath(helper_bin),
    "type": "stdio",
    "allowed_origins": ["chrome-extension://%s/" % ext_id],
}
if os_name == "darwin":
    candidates = [
        os.path.join(home, "Library", "Application Support", "Google", "Chrome", "NativeMessagingHosts"),
        os.path.join(home, "Library", "Application Support", "Chromium", "NativeMessagingHosts"),
        os.path.join(home, "Library", "Application Support", "Helium", "NativeMessagingHosts"),
        os.path.join(home, "Library", "Application Support", "imput", "Helium", "NativeMessagingHosts"),
    ]
else:
    candidates = [
        os.path.join(home, ".config", "google-chrome", "NativeMessagingHosts"),
        os.path.join(home, ".config", "chromium", "NativeMessagingHosts"),
        os.path.join(home, ".config", "helium", "NativeMessagingHosts"),
        os.path.join(home, ".config", "imput", "Helium", "NativeMessagingHosts"),
    ]
written = 0
for d in candidates:
    try:
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "com.heliumyncer.helper.json"), "w", encoding="utf-8") as fh:
            json.dump(manifest, fh, ensure_ascii=False, indent=2)
        written += 1
    except Exception:
        pass
sys.exit(0 if written else 1)
PY
  then
    printf 'Native helper not installed (optional): could not write manifest/config\n'
    return 0
  fi
  printf 'Native helper installed: %s\n' "$helper_bin"
  return 0
}

DATA_DIR="$(find_data_dir)"
LOCAL_STATE="$DATA_DIR/Local State"
BACKUP="$LOCAL_STATE.helium-syncer.bak"

if [ "$UNDO" = "1" ]; then
  [ -f "$BACKUP" ] || die "no backup found at $BACKUP"
  wait_closed
  cp "$BACKUP" "$LOCAL_STATE"
  printf 'Restored Local State from %s\n' "$BACKUP"
  exit 0
fi

[ -n "$SERVER" ] || { printf 'Heliumyncer server address (e.g. http://192.168.1.10:8799): '; IFS= read -r SERVER; }
SERVER="$(printf '%s' "$SERVER" | sed 's/[[:space:]]*$//; s:/*$::')"
case "$SERVER" in
  http://*|https://*) ;;
  *) SERVER="https://$SERVER" ;;
esac
case "$SERVER" in
  http://localhost*|http://127.*|http://10.*|http://192.168.*|http://172.1[6-9].*|http://172.2[0-9].*|http://172.3[01].*|http://100.6[4-9].*|http://100.[7-9][0-9].*|http://100.1[01][0-9].*|http://100.12[0-7].*|http://*.local*|http://*.local:*|http://*.ts.net*) ;;
  http://*)
    if [ "${HELIUM_SYNCER_ALLOW_HTTP:-0}" != "1" ]; then
      die "Refusing plain HTTP to a non-private address ($SERVER). Use https:// or set HELIUM_SYNCER_ALLOW_HTTP=1."
    fi ;;
  https://*) ;;
  *) die "Not a valid server address: $SERVER" ;;
esac

command -v python3 >/dev/null 2>&1 || die "python3 is required to edit Local State safely"

printf 'Heliumyncer tweak\nServer: %s\n' "$SERVER"
command -v curl >/dev/null 2>&1 || die "curl is required"
INFO="$(curl -fsS --max-time 15 "$SERVER/api/v1/info")" || die "Cannot reach a Heliumyncer server at $SERVER"
case "$INFO" in
  *'"service":"helium-syncer"'*) ;;
  *) die "$SERVER is not a Heliumyncer server" ;;
esac
printf 'OK  Server reachable\n'

wait_closed
mkdir -p "$DATA_DIR"
if [ -f "$LOCAL_STATE" ] && [ ! -f "$BACKUP" ]; then cp "$LOCAL_STATE" "$BACKUP"; fi

python3 - "$LOCAL_STATE" <<'PY'
import json, os, sys
path = sys.argv[1]
flag = 'extension-mime-request-handling@2'
data = {}
if os.path.exists(path):
    raw = open(path, 'r', encoding='utf-8').read().strip()
    if raw:
        try:
            data = json.loads(raw)
        except Exception as exc:
            sys.stderr.write('error: cannot parse Local State: %s\n' % exc)
            sys.exit(1)
if not isinstance(data, dict):
    data = {}
browser = data.get('browser')
if not isinstance(browser, dict):
    browser = {}
    data['browser'] = browser
flags = browser.get('enabled_labs_experiments')
if not isinstance(flags, list):
    flags = []
flags = [f for f in flags if isinstance(f, str) and not f.startswith('extension-mime-request-handling@')]
flags.append(flag)
browser['enabled_labs_experiments'] = flags
tmp = path + '.helium-syncer.tmp'
with open(tmp, 'w', encoding='utf-8') as fh:
    json.dump(data, fh, ensure_ascii=False, separators=(',', ':'))
os.replace(tmp, path)
print('Enabled Helium flag: %s' % flag)
PY

install_native_helper || true

if [ "$NO_LAUNCH" = "1" ]; then exit 0; fi
case "$(uname -s)" in
  Darwin)
    if [ -d "/Applications/Helium.app" ]; then
      open -a "/Applications/Helium.app" "$SERVER/install"
    else
      printf 'Open %s/install in Helium.\n' "$SERVER"
    fi ;;
  *)
    if command -v helium >/dev/null 2>&1; then
      helium "$SERVER/install" >/dev/null 2>&1 &
    elif command -v helium-browser >/dev/null 2>&1; then
      helium-browser "$SERVER/install" >/dev/null 2>&1 &
    else
      printf 'Open %s/install in Helium.\n' "$SERVER"
    fi ;;
esac
printf "Opened %s/install in Helium. Click 'Install extension' and approve 'Add extension'.\n" "$SERVER"
