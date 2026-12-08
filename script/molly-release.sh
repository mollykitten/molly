#!/usr/bin/env bash
# Builds Molly for macOS and turns it into a DMG: signed with a Developer ID Application certificate, notarized and
# stapled, or, with --unsigned, as the plain build. The GitHub workflow .github/workflows/molly-release.yml calls this
# same script, so a run on your Mac and a run in Actions do the same thing. Setup and background: docs/molly/release.md.
#
#   script/molly-release.sh [build|package|feed|all] --version <x.y.z> [options]
#
#   build     CLI, desktop app and its unsigned .app tarball (dist/desktop/opencode-desktop-mac-<arch>.app.tar)
#   package   sign, make the DMG and the update zip with latest-mac.yml, notarize, staple, check. Needs the tarball
#   feed      the zip's .blockmap for delta updates. Runs repository code (app-builder-lib), so it comes after signing
#   all       all three (default)
#
#   --version <v>    the version of the build and the DMG (required), for example 0.1.0 or 0.2.0-rc.1
#   --out <dir>      where the DMG, its .sha256, the update zip, its .blockmap, latest-mac.yml and summary.md go.
#                    Default: dist/molly-release/<version>
#   --unsigned       do not sign or notarize; the DMG is named Molly-<v>-<arch>-unsigned.dmg, the zip
#                    Molly-<v>-<arch>-unsigned-mac.zip
#   --skip-install   do not run `bun install` (Actions has done it)
#   --launch-check   start the packaged app once in a throwaway home and wait for its service (see below)
#
# Signing (the default) reads, from the environment:
#   MOLLY_SIGN_IDENTITY   name or SHA-1 of the "Developer ID Application" identity. Default: the first one found
#   MOLLY_KEYCHAIN        keychain to look in and sign from. Default: the user's search list
# and one way to notarize:
#   MOLLY_NOTARY_PROFILE  a notarytool keychain profile (`xcrun notarytool store-credentials`), the way on your Mac
#   or MOLLY_ASC_KEY_P8_BASE64 + MOLLY_ASC_KEY_ID + MOLLY_ASC_ISSUER_ID, an App Store Connect API key, the way in CI
#
# The launch check starts the finished app with script/molly-smoke-launch.sh and waits until the bundled server has
# registered itself. A hardened-runtime build that lacks an entitlement fails here, not on a stranger's Mac.
set -euo pipefail
umask 077

root="$(cd "$(dirname "$0")/.." && pwd)"
res="$root/script/molly-release"

die() {
  echo "molly-release: $*" >&2
  exit 1
}

log() {
  echo "molly-release: $*" >&2
}

stage=all
version=""
out=""
signed=1
skip_install=0
launch_check=0
while [ $# -gt 0 ]; do
  case "$1" in
    build | package | feed | all) stage="$1" ;;
    --version) [ $# -ge 2 ] || die "--version needs a value"; version="$2"; shift ;;
    --out) [ $# -ge 2 ] || die "--out needs a value"; out="$2"; shift ;;
    --unsigned) signed=0 ;;
    --skip-install) skip_install=1 ;;
    --launch-check) launch_check=1 ;;
    -h | --help) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 0 ;;
    *) die "unknown argument: $1 (see --help)" ;;
  esac
  shift
done

[ "$(uname -s)" = Darwin ] || die "this builds the macOS app and needs macOS"
case "$(uname -m)" in
  arm64) arch=arm64 ;;
  x86_64) arch=x64 ;;
  *) die "unsupported CPU: $(uname -m)" ;;
esac
# No build metadata (+...): semver ignores it when electron-updater compares versions, so 0.4.0+2 would never update
# 0.4.0, and the + would end up in the file names and download URLs of the update feed.
[[ "$version" != *+* ]] || die "--version must not carry build metadata (+...): electron-updater ignores it when comparing versions and it would end up in the file names; got '$version'"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z.-]+)?$ ]] || die "--version must look like 0.1.0 or 0.2.0-rc.1, got '$version'"
[ -n "$out" ] || out="$root/dist/molly-release/$version"
mkdir -p "$out"
out="$(cd "$out" && pwd -P)"

suffix=""
[ "$signed" = 1 ] || suffix="-unsigned"
dmg="$out/Molly-$version-$arch$suffix.dmg"
# The update zip electron-updater downloads. Its name carries the version: the updater finds the previous release's
# .blockmap by replacing the new version with the running one in the zip's URL.
zip="$out/Molly-$version-$arch$suffix-mac.zip"
tarball="$root/dist/desktop/opencode-desktop-mac-$arch.app.tar"
work="$out/work"
bundle_id="software.kitten.molly"

# ---------------------------------------------------------------------------------------------------------------------
# build

build() {
  local want
  want="$(sed -n 's/.*"packageManager": *"bun@\([^"]*\)".*/\1/p' "$root/package.json")"
  [ -n "$want" ] || die "no packageManager in package.json"
  [ "$(bun --version)" = "$want" ] || die "bun $(bun --version) is first on PATH, the repository needs $want (export PATH=~/.local/share/bun-$want/node_modules/.bin:\$PATH)"

  export OPENCODE_CHANNEL=latest OPENCODE_VERSION="$version"
  cd "$root"
  [ "$skip_install" = 1 ] || bun install --frozen-lockfile
  log "building the server binary"
  (cd packages/cli && bun run build --single --skip-install)
  log "building and packing the desktop app"
  (cd packages/desktop && bun run build && bun run pack)
  [ -f "$tarball" ] || die "pack did not produce $tarball"
}

# ---------------------------------------------------------------------------------------------------------------------
# signing

identity="${MOLLY_SIGN_IDENTITY:-}"
keychain="${MOLLY_KEYCHAIN:-}"
notary=()
key_file=""

cleanup() {
  trap - EXIT
  [ -z "$key_file" ] || rm -f "$key_file"
  [ ! -d "$work/mnt" ] || hdiutil detach -force "$work/mnt" > /dev/null 2>&1 || true
  [ ! -d "$out/launch-check" ] || rm -rf "$out/launch-check"
}
trap cleanup EXIT

signing_setup() {
  if [ -z "$identity" ]; then
    identity="$(security find-identity -v -p codesigning ${keychain:+"$keychain"} |
      sed -n 's/^ *[0-9]*) \([0-9A-F]\{40\}\) "Developer ID Application:.*/\1/p' | head -n 1)"
  fi
  [ -n "$identity" ] || die "no 'Developer ID Application' identity found${keychain:+ in $keychain}; see docs/molly/release.md, or pass --unsigned"

  if [ -n "${MOLLY_NOTARY_PROFILE:-}" ]; then
    notary=(--keychain-profile "$MOLLY_NOTARY_PROFILE")
  elif [ -n "${MOLLY_ASC_KEY_P8_BASE64:-}" ] && [ -n "${MOLLY_ASC_KEY_ID:-}" ] && [ -n "${MOLLY_ASC_ISSUER_ID:-}" ]; then
    key_file="$(mktemp "${TMPDIR:-/tmp}/molly-asc-key.XXXXXX")"
    printf '%s' "$MOLLY_ASC_KEY_P8_BASE64" | base64 --decode > "$key_file"
    notary=(--key "$key_file" --key-id "$MOLLY_ASC_KEY_ID" --issuer "$MOLLY_ASC_ISSUER_ID")
  else
    die "no notarization credentials: set MOLLY_NOTARY_PROFILE, or MOLLY_ASC_KEY_P8_BASE64 with MOLLY_ASC_KEY_ID and MOLLY_ASC_ISSUER_ID; see docs/molly/release.md"
  fi
}

# sign <path> <entitlements>: hardened runtime and a secure timestamp, as notarization requires.
sign() {
  codesign --force --timestamp --options runtime --entitlements "$2" --sign "$identity" ${keychain:+--keychain "$keychain"} "$1"
}

# Every nested Mach-O file and bundle, deepest first, then the app itself, so no signature is sealed over a file that
# changes afterwards. The bundled server gets its own entitlements; Electron and its helpers share the app's.
sign_app() {
  local app="$1" list item
  list="$work/sign-list.txt"
  {
    find "$app/Contents" -type f -print0 | while IFS= read -r -d '' file; do
      case "$(file -b --mime-type "$file")" in application/x-mach-binary*) printf '%s\n' "$file" ;; esac
    done
    find "$app/Contents" -type d \( -name '*.app' -o -name '*.framework' \) -print
  } | awk -F/ '{ print NF "\t" $0 }' | sort -t "$(printf '\t')" -k1,1nr | cut -f2- > "$list"
  log "signing $(wc -l < "$list" | tr -d ' ') items"
  while IFS= read -r item; do
    if [ "$item" = "$app/Contents/Resources/opencode-cli" ]; then
      sign "$item" "$res/entitlements/desktop-cli.plist"
    else
      sign "$item" "$res/entitlements/desktop.plist"
    fi
  done < "$list"
  sign "$app" "$res/entitlements/desktop.plist"
}

# Gate: the signature is whole, uses the hardened runtime and comes from a Developer ID.
verify_signed_app() {
  local app="$1" info
  codesign --verify --deep --strict --verbose=2 "$app"
  info="$(codesign -dvv "$app" 2>&1)"
  grep -q 'flags=0x[0-9a-f]*(.*runtime' <<< "$info" || die "$app is not signed with the hardened runtime"
  grep -q 'Authority=Developer ID Application' <<< "$info" || die "$app is not signed by a Developer ID Application certificate"
}

notarize() {
  local file="$1" result id
  result="$work/notary-$(basename "$file").json"
  log "notarizing $(basename "$file") (this waits for Apple, usually a few minutes)"
  xcrun notarytool submit "$file" "${notary[@]}" --wait --timeout 45m --output-format json > "$result" || true
  id="$(plutil -extract id raw -o - "$result" 2> /dev/null || true)"
  if [ "$(plutil -extract status raw -o - "$result" 2> /dev/null || true)" != Accepted ]; then
    [ -z "$id" ] || xcrun notarytool log "$id" "${notary[@]}" >&2 || true
    die "notarization was not accepted (submission ${id:-unknown})"
  fi
}

# ---------------------------------------------------------------------------------------------------------------------
# DMG

make_dmg() {
  local app="$1" venv stamp
  venv="${MOLLY_RELEASE_VENV:-$HOME/.cache/molly-release/venv}"
  stamp="$(shasum -a 256 "$res/requirements.txt" | cut -c1-16)"
  if [ "$(cat "$venv/.stamp" 2> /dev/null || true)" != "$stamp" ]; then
    log "installing dmgbuild into $venv"
    rm -rf "$venv"
    python3 -m venv "$venv"
    "$venv/bin/pip" install --quiet --disable-pip-version-check --require-hashes -r "$res/requirements.txt"
    echo "$stamp" > "$venv/.stamp"
  fi

  # One TIFF with both densities, so the background is sharp on Retina displays.
  tiffutil -cathidpicheck "$res/background.png" "$res/background@2x.png" -out "$work/background.tiff"
  rm -f "$dmg"
  "$venv/bin/dmgbuild" -s "$res/dmg-settings.py" \
    -D app="$app" -D background="$work/background.tiff" -D icon="$app/Contents/Resources/icon.icns" \
    "Molly" "$dmg"
}

# Mounts the finished DMG read-only, checks the app inside and runs the given function on it. The volume is detached
# again before this returns.
with_mounted_dmg() {
  local mnt="$work/mnt"
  mkdir -p "$mnt"
  hdiutil attach -readonly -nobrowse -noverify -mountpoint "$mnt" "$dmg" > /dev/null
  local status=0
  "$@" "$mnt/Molly.app" || status=$?
  hdiutil detach "$mnt" > /dev/null || hdiutil detach -force "$mnt" > /dev/null
  rmdir "$mnt" 2> /dev/null || true
  return "$status"
}

# Gate: the app (in the DMG or in the update zip) is Molly of the requested version, updates from Molly's GitHub
# releases and carries its license files. Signed builds also carry their own ticket and pass Gatekeeper.
check_app() {
  local app="$1" id ver feed line
  [ -d "$app" ] || die "no Molly.app at $app"
  id="$(plutil -extract CFBundleIdentifier raw -o - "$app/Contents/Info.plist")"
  ver="$(plutil -extract CFBundleShortVersionString raw -o - "$app/Contents/Info.plist")"
  [ "$id" = "$bundle_id" ] || die "bundle id is $id, expected $bundle_id"
  [ "$ver" = "$version" ] || die "bundle version is $ver, expected $version"
  # Gate: electron-updater turns itself on only when this file is there, and it must name Molly's own releases.
  feed="$app/Contents/Resources/app-update.yml"
  [ -f "$feed" ] || die "no app-update.yml in the app; it could not update itself"
  for line in "provider: github" "owner: mollykitten" "repo: molly"; do
    grep -qx "$line" "$feed" || die "app-update.yml lacks '$line'"
  done
  # Gate: the license files MIT and the bundled projects require are in the app and not empty.
  "$res/check-licenses.sh" "$app/Contents/Resources/licenses" || die "the license files are missing or empty in the app (see docs/molly/release.md)"
  log "the app at $app is $id $ver"
  codesign --verify --deep --strict "$app" || die "the app's signature is broken after packing"
  [ "$signed" = 0 ] || { verify_signed_app "$app"; xcrun stapler validate "$app"; spctl --assess --type execute --verbose=2 "$app"; }
}

# Starts the app from a copy of the DMG's contents, as a user would, and waits for its server to register.
launch_app_check() {
  local app="$1" root_dir="$out/launch-check" state pid="" up=0 tries=0
  rm -rf "$root_dir"
  mkdir -p "$root_dir"
  ditto "$app" "$root_dir/Molly.app"
  state="$root_dir/home/.local/state/molly/service.json"
  "$root/script/molly-smoke-launch.sh" "$root_dir" --app "$root_dir/Molly.app" > "$root_dir/launch.log" 2>&1 &
  local launcher=$!
  while [ "$tries" -lt 120 ] && kill -0 "$launcher" 2> /dev/null; do
    pid="$(plutil -extract pid raw -o - "$state" 2> /dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2> /dev/null; then
      up=1
      break
    fi
    sleep 1
    tries=$((tries + 1))
  done
  kill -TERM "$launcher" 2> /dev/null || true
  wait "$launcher" 2> /dev/null || true
  if [ "$up" = 0 ]; then
    tail -n 40 "$root_dir/launch.log" >&2 || true
    die "the packaged app did not start its server within two minutes"
  fi
  log "launch check passed: the app started and its server registered (pid $pid)"
}

# ---------------------------------------------------------------------------------------------------------------------
# package

package() {
  [ -f "$tarball" ] || die "no $tarball; run the build stage first"
  [ "$signed" = 0 ] || signing_setup
  # The notary arguments are built (the key file stays until the exit trap removes it). Nothing after this point,
  # neither dmgbuild nor the launched app, gets the API key from the environment.
  unset MOLLY_ASC_KEY_P8_BASE64 MOLLY_ASC_KEY_ID MOLLY_ASC_ISSUER_ID

  rm -rf "$work"
  mkdir -p "$work/app"
  tar -xf "$tarball" -C "$work/app"
  [ -d "$work/app/Molly.app" ] || die "the tarball does not hold Molly.app"
  local app="$work/app/Molly.app"

  if [ "$signed" = 1 ]; then
    sign_app "$app"
    verify_signed_app "$app"
    # The app gets its own ticket first, so a copy dragged out of the DMG passes Gatekeeper offline too.
    ditto -c -k --keepParent "$app" "$work/Molly-app.zip"
    notarize "$work/Molly-app.zip"
    xcrun stapler staple "$app"
    xcrun stapler validate "$app"
  fi

  # The update zip holds the stapled app, the same one the DMG gets. --sequesterRsrc keeps extended attributes out of
  # the archive's file data, as electron-builder's zip target does, so Squirrel.Mac unpacks a valid signature.
  ditto -c -k --sequesterRsrc --keepParent "$app" "$zip"
  "$res/latest-mac.sh" "$zip" "$version" "$root/docs/molly/notes/$version.md"

  make_dmg "$app"

  if [ "$signed" = 1 ]; then
    codesign --force --timestamp --sign "$identity" ${keychain:+--keychain "$keychain"} "$dmg"
    notarize "$dmg"
    xcrun stapler staple "$dmg"
    xcrun stapler validate "$dmg"
    codesign --verify --verbose=2 "$dmg"
    spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
  fi

  with_mounted_dmg check_app
  # Gate: the app in the update zip unpacks whole, with its signature and ticket, as the updater will unpack it.
  mkdir -p "$work/zip-check"
  ditto -x -k "$zip" "$work/zip-check"
  check_app "$work/zip-check/Molly.app"
  [ "$launch_check" = 0 ] || with_mounted_dmg launch_app_check

  # The hash comes last: stapling changes the file.
  (cd "$out" && shasum -a 256 "$(basename "$dmg")" > "$(basename "$dmg").sha256")
  chmod 644 "$dmg" "$dmg.sha256" "$zip" "$out/latest-mac.yml"
  summarize
  rm -rf "$work"
}

summarize() {
  local name sha size state
  name="$(basename "$dmg")"
  sha="$(cut -d ' ' -f 1 "$dmg.sha256")"
  size="$(du -h "$dmg" | cut -f 1)"
  if [ "$signed" = 1 ]; then
    state="signed with Developer ID, notarized and stapled"
    echo signed > "$out/state"
  else
    state="**unsigned**: not signed with a Developer ID and not notarized. macOS will warn when it is opened for the first time"
    echo unsigned > "$out/state"
  fi
  {
    echo "### Molly $version ($arch)"
    echo
    echo "- State: $state"
    echo "- File: \`$name\` ($size)"
    echo "- SHA-256: \`$sha\`"
    echo "- Update: \`$(basename "$zip")\` ($(du -h "$zip" | cut -f 1)), its \`.blockmap\` and \`latest-mac.yml\`"
    echo "- Bundle id: \`$bundle_id\`"
  } > "$out/summary.md"
  cat "$out/summary.md" >&2
  if [ "$signed" = 0 ]; then
    echo "::notice title=Molly build is unsigned::$name is not signed or notarized (no signing secrets)." >&2
  fi
  [ -z "${GITHUB_STEP_SUMMARY:-}" ] || cat "$out/summary.md" >> "$GITHUB_STEP_SUMMARY"
}

# ---------------------------------------------------------------------------------------------------------------------
# feed

# The zip's block map, from latest-mac.yml and the zip package wrote. A separate stage because it runs app-builder-lib
# from node_modules: in Actions it runs after the signing keychain is gone.
feed() {
  [ -f "$out/latest-mac.yml" ] || die "no $out/latest-mac.yml; run the package stage first"
  bun "$res/blockmap.ts" "$out"
  chmod 644 "$out"/*-mac.zip.blockmap
}

case "$stage" in
  build) build ;;
  package) package ;;
  feed) feed ;;
  all) build && package && feed ;;
esac
