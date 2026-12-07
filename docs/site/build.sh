#!/usr/bin/env bash
# Build the Molly docs (English and Russian) into build/docs/, or build and serve them.
# The site lives at https://molly.kitten.software/docs/, so build/ mirrors the URL: build/docs/en, build/docs/ru.
#   ./build.sh            build both languages, strict: any warning fails the build
#   ./build.sh serve      build, then serve build/ at http://127.0.0.1:8090/docs/ (PORT=... to change)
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
cp root.html build/docs/index.html
# The Worker serves the nearest 404.html: /docs/ru/... gets the Russian one, anything else under /docs/ the English one.
# The theme writes absolute /docs/en/... asset paths into it, so the copy works one level up.
cp build/docs/en/404.html build/docs/404.html
echo "Built build/docs/en and build/docs/ru."

if [[ "${1:-}" == "serve" ]]; then
  PORT="${PORT:-8090}"
  echo "Serving http://127.0.0.1:$PORT/docs/"
  exec python3 -m http.server "$PORT" --bind 127.0.0.1 --directory build
fi
