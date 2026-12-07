#!/usr/bin/env bash
# Gate for the license files in a built Molly.app: script/molly-release.sh runs it on the app inside the DMG. Plain bash on
# purpose, so the signing step runs no repository code beyond the shell. packages/desktop/script/verify-licenses.ts makes
# the same check before the app is signed; keep the two lists the same.
#
#   script/molly-release/check-licenses.sh <Molly.app/Contents/Resources/licenses> [--no-electron]
#
# Fails when LICENSE or THIRD_PARTY_NOTICES.txt (and, without --no-electron, LICENSE.electron.txt and
# LICENSES.chromium.html) is missing, empty or lacks the OpenCode copyright line it has to carry.
set -euo pipefail

dir="${1:-}"
[ -n "$dir" ] || { echo "usage: check-licenses.sh <licenses dir> [--no-electron]" >&2; exit 2; }
electron=1
[ "${2:-}" != --no-electron ] || electron=0

failed=0

# need <file> [text the file must contain]
need() {
  if [ ! -f "$dir/$1" ]; then
    echo "licenses: $1 is missing in $dir" >&2
    failed=1
  elif [ ! -s "$dir/$1" ]; then
    echo "licenses: $1 is empty in $dir" >&2
    failed=1
  elif [ -n "${2:-}" ] && ! grep -qF -- "$2" "$dir/$1"; then
    echo "licenses: $1 does not contain \"$2\"" >&2
    failed=1
  fi
}

need LICENSE "MIT License"
need THIRD_PARTY_NOTICES.txt "Copyright (c) 2025 opencode"
if [ "$electron" = 1 ]; then
  need LICENSE.electron.txt
  need LICENSES.chromium.html
fi

exit "$failed"
