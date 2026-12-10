#!/usr/bin/env bash
# Writes latest-mac.yml, the update feed file electron-updater reads from a Molly release, beside the app's zip.
# script/molly-release.sh runs it on the zip of the stapled app. Plain bash on purpose, like check-licenses.sh: the
# signing step runs no repository code beyond the shell. The zip's .blockmap (for delta updates) comes later from
# script/molly-release/blockmap.ts, which checks it against the hash written here.
#
#   script/molly-release/latest-mac.sh <Molly-<version>-<arch>-mac.zip> <version> [<notes.md>]
#
# The format is the one electron-builder writes for a zip target: sha512 is the base64 of the zip's binary SHA-512.
# releaseNotes holds the notes file (docs/molly/notes/<version>.md) when it exists. Without the field the updater would
# show the whole body of the GitHub release, download instructions and all.
set -euo pipefail

zip="${1:-}"
version="${2:-}"
notes="${3:-}"
[ -f "$zip" ] && [ -n "$version" ] || { echo "usage: latest-mac.sh <zip> <version> [<notes.md>]" >&2; exit 2; }

name="$(basename "$zip")"
sha512="$(shasum -a 512 -b "$zip" | cut -d ' ' -f 1 | xxd -r -p | base64)"
size="$(stat -f %z "$zip")"

feed="$(dirname "$zip")/latest-mac.yml"
cat > "$feed" << EOF
version: $version
files:
  - url: $name
    sha512: $sha512
    size: $size
path: $name
sha512: $sha512
releaseDate: '$(date -u +%Y-%m-%dT%H:%M:%S.000Z)'
EOF

# A literal block scalar: every line indented by two spaces, blank lines left empty, the final newline stripped. The
# explicit indentation indicator (2) keeps notes whose first line starts with spaces valid: without it YAML takes the
# indentation from that line.
if [ -n "$notes" ] && [ -f "$notes" ]; then
  echo "releaseNotes: |2-" >> "$feed"
  sed -e 's/^/  /' -e 's/^ *$//' "$notes" >> "$feed"
fi
