#!/usr/bin/env bash
# Launches the packaged Molly.app for a test or a smoke run, isolated from the real user account, and stops the app and
# its background service when this script exits (normally, on Ctrl-C, or when whoever started it kills it).
#
#   script/molly-smoke-launch.sh <root> [--app /path/to/Molly.app] [-- extra args for the app]
#
#   <root>   a directory for this run. The fake home is <root>/home; it is created if missing. For a sandbox test, pick a
#            directory that is NOT under /tmp, /private/tmp or $TMPDIR: the sandbox allows writes there, so a "write
#            outside the worktree" check would pass for the wrong reason.
#   --app    the bundle to run. Default: $MOLLY_APP, else packages/desktop/dist/mac-arm64/Molly.app in this checkout.
#
# Environment passes through (OPENCODE_DESKTOP_REMOTE_DEBUGGING_PORT, which only a debug-channel build honors, and so on),
# except that HOME and CFFIXED_USER_HOME point at the fake home and XDG_* are unset.
#
# Why --use-mock-keychain: Chromium's os_crypt (Electron safeStorage) creates its key in the user's login keychain. Under
# a fake HOME there is no login keychain, so macOS shows "Keychain Not Found ... 'Molly Key'" on the real screen. The
# switch makes Chromium use an in-memory keychain, so the real keychain is never touched. Never launch Molly under a
# fake home without it; this script is the one way to do it.
set -u

usage() {
  awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
  exit "${1:-2}"
}

root=""
app="${MOLLY_APP:-}"
extra=()
while [ $# -gt 0 ]; do
  case "$1" in
    -h | --help) usage 0 ;;
    --app)
      [ $# -ge 2 ] || usage
      app="$2"
      shift 2
      ;;
    --)
      shift
      extra=("$@")
      break
      ;;
    -*) echo "unknown option: $1" >&2; usage ;;
    *)
      [ -z "$root" ] || usage
      root="$1"
      shift
      ;;
  esac
done
[ -n "$root" ] || usage

if [ -z "$app" ]; then
  checkout="$(cd "$(dirname "$0")/.." && pwd)"
  app="$checkout/packages/desktop/dist/mac-arm64/Molly.app"
fi
# The executable is named after the channel ("Molly", "Molly Beta", "Molly Dev"): read it from the bundle.
exe="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist" 2>/dev/null || echo Molly)"
binary="$app/Contents/MacOS/$exe"
[ -x "$binary" ] || { echo "no Molly binary at $binary (use --app)" >&2; exit 2; }

mkdir -p "$root/home" || exit 2
root="$(cd "$root" && pwd -P)"
fake="$root/home"
case "$root" in
  /tmp/* | /private/tmp/* | /var/folders/* | "${TMPDIR:-/nonexistent}"*)
    echo "note: $root is under a temp directory; the sandbox allows writes there (see --help)" >&2
    ;;
esac

# Stops one process politely, then hard, and only a process whose command line mentions this run's root.
stop() {
  local pid="$1" tries=0
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null || return 0
  case "$(ps -p "$pid" -o command= 2>/dev/null)" in *"$root"* | *"$binary"*) ;; *) return 0 ;; esac
  kill "$pid" 2>/dev/null
  while kill -0 "$pid" 2>/dev/null && [ "$tries" -lt 50 ]; do
    sleep 0.1
    tries=$((tries + 1))
  done
  kill -9 "$pid" 2>/dev/null
  return 0
}

app_pid=""
cleanup() {
  trap - EXIT INT TERM HUP
  stop "$app_pid"
  # The service outlives the window by default. Its pid comes from the registration file of THIS fake home, never from
  # a name or a port, and it is only stopped when its command line is inside this root.
  state="$fake/.local/state/molly/service.json"
  if [ -f "$state" ]; then
    svc="$(sed -n 's/.*"pid" *: *\([0-9][0-9]*\).*/\1/p' "$state" | head -1)"
    stop "$svc"
  fi
  # Whatever else this run left behind (a service that had not registered yet): processes started from inside this
  # root's fake home, found by their command line, which contains the root. Never by name or port.
  for pid in $(pgrep -f -- "$fake/" 2>/dev/null); do
    [ "$pid" = "$$" ] || stop "$pid"
  done
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

unset XDG_CONFIG_HOME XDG_DATA_HOME XDG_STATE_HOME XDG_CACHE_HOME XDG_RUNTIME_DIR
export HOME="$fake" CFFIXED_USER_HOME="$fake"

echo "molly-smoke-launch: home=$fake app=$app (mock keychain)" >&2
"$binary" --use-mock-keychain ${extra[@]+"${extra[@]}"} &
app_pid=$!
echo "molly-smoke-launch: pid=$app_pid" >&2
wait "$app_pid"
exit $?
