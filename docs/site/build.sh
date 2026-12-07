#!/usr/bin/env bash
# Build the Molly docs (English and Russian) into build/, or build and serve them.
#   ./build.sh            build both languages, strict: any warning fails the build
#   ./build.sh serve      build, then serve build/ at http://127.0.0.1:8090 (PORT=... to change)
# Needs zensical on PATH (pip install -r requirements.txt) or ZENSICAL=/path/to/zensical.
set -euo pipefail
cd "$(dirname "$0")"

ZENSICAL="${ZENSICAL:-zensical}"
python3 check_images.py
rm -rf build
for lang in en ru; do
  echo "== $lang"
  "$ZENSICAL" build --strict --clean -f "zensical.$lang.toml"
done
cp root.html build/index.html
echo "Built build/en and build/ru."

if [[ "${1:-}" == "serve" ]]; then
  PORT="${PORT:-8090}"
  echo "Serving http://127.0.0.1:$PORT/"
  exec python3 -m http.server "$PORT" --bind 127.0.0.1 --directory build
fi
