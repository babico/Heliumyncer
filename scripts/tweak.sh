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
    -h|--help) sed -n '2,20p' "$0" 2>/dev/null || true; exit 0 ;;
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
