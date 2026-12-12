#!/usr/bin/env bash
# The archives of Molly's CLI for remote machines (SSH) and the manifest the app carries to check them before it
# installs one. script/molly-release.sh runs it in the remote-cli, build and package stages. Plain bash on purpose,
# like latest-mac.sh: the signing step runs no repository code beyond the shell.
#
#   script/molly-release/remote-cli.sh targets
#   script/molly-release/remote-cli.sh archive <package-dir> <archive.tgz>      <package-dir>: bin/opencode, package.json
#   script/molly-release/remote-cli.sh manifest <dir> <version> <target>...     writes <dir>/remote-cli.json
#   script/molly-release/remote-cli.sh check <manifest> <dir> <version> <target>...
#
# An archive holds package/bin/opencode (mode 755) and package/package.json, named molly-cli-<version>-<target>.tgz.
# The same input files give the same bytes: fixed owner, mode, order and mtime, no AppleDouble files or extended
# attributes, no time stamp in the gzip header.
set -euo pipefail

targets="linux-x64-baseline linux-arm64 linux-x64-baseline-musl linux-arm64-musl darwin-arm64"

die() {
  echo "remote-cli: $*" >&2
  exit 1
}

base_url() { echo "https://github.com/mollykitten/molly/releases/download/molly-v$1/"; }
archive_name() { echo "molly-cli-$1-$2.tgz"; }
sha256_of() { shasum -a 256 -b "$1" | cut -d ' ' -f 1; }
size_of() { stat -f %z "$1"; }

stage=""
trap '[ -z "$stage" ] || rm -rf "$stage"' EXIT

archive() {
  local src="$1" dest="$2"
  [ -f "$src/bin/opencode" ] || die "no $src/bin/opencode"
  [ -f "$src/package.json" ] || die "no $src/package.json"
  stage="$(mktemp -d "${TMPDIR:-/tmp}/molly-remote-cli.XXXXXX")"
  mkdir -p "$stage/package/bin"
  cp "$src/bin/opencode" "$stage/package/bin/opencode"
  cp "$src/package.json" "$stage/package/package.json"
  chmod 755 "$stage/package/bin/opencode"
  chmod 644 "$stage/package/package.json"
  TZ=UTC touch -t 202001010000.00 "$stage/package/bin/opencode" "$stage/package/package.json"
  COPYFILE_DISABLE=1 tar --format ustar --no-mac-metadata --no-xattrs --uid 0 --gid 0 --numeric-owner \
    -C "$stage" -cf - package/bin/opencode package/package.json | gzip -n > "$dest"
  chmod 644 "$dest"
}

manifest() {
  local dir="$1" version="$2" target file separator=""
  shift 2
  [ $# -gt 0 ] || die "manifest needs at least one target"
  {
    printf '{\n  "version": "%s",\n  "baseUrl": "%s",\n  "targets": {' "$version" "$(base_url "$version")"
    for target in "$@"; do
      file="$(archive_name "$version" "$target")"
      [ -f "$dir/$file" ] || die "no $dir/$file"
      printf '%s\n    "%s": { "file": "%s", "sha256": "%s", "size": %s }' \
        "$separator" "$target" "$file" "$(sha256_of "$dir/$file")" "$(size_of "$dir/$file")"
      separator=","
    done
    printf '\n  }\n}\n'
  } > "$dir/remote-cli.json"
  chmod 644 "$dir/remote-cli.json"
}

# field <manifest> <key path>: empty when the manifest does not have it.
field() { plutil -extract "$2" raw -o - "$1" 2> /dev/null || true; }

check() {
  local manifest="$1" dir="$2" version="$3" target file inside
  shift 3
  [ $# -gt 0 ] || die "check needs at least one target"
  [ -f "$manifest" ] || die "no $manifest"
  [ "$(field "$manifest" version)" = "$version" ] || die "$manifest is for version '$(field "$manifest" version)', expected $version"
  [ "$(field "$manifest" baseUrl)" = "$(base_url "$version")" ] || die "$manifest has the wrong baseUrl: '$(field "$manifest" baseUrl)'"
  for target in "$@"; do
    file="$(archive_name "$version" "$target")"
    [ "$(field "$manifest" "targets.$target.file")" = "$file" ] || die "$manifest does not list $file for $target"
    [ -f "$dir/$file" ] || die "no $dir/$file"
    [ "$(field "$manifest" "targets.$target.sha256")" = "$(sha256_of "$dir/$file")" ] || die "the sha256 of $file does not match $manifest"
    [ "$(field "$manifest" "targets.$target.size")" = "$(size_of "$dir/$file")" ] || die "the size of $file does not match $manifest"
    # The CLI's own version is the app's, so `opencode --version` on the remote machine answers what the app expects.
    inside="$(tar -xOzf "$dir/$file" package/package.json | plutil -extract version raw -o - - 2> /dev/null || true)"
    [ "$inside" = "$version" ] || die "$file holds version '$inside', expected $version"
  done
}

command="${1:-}"
[ $# -eq 0 ] || shift
case "$command" in
  targets) echo "$targets" ;;
  archive) [ $# -eq 2 ] || die "usage: archive <package-dir> <archive.tgz>"; archive "$@" ;;
  manifest) [ $# -ge 3 ] || die "usage: manifest <dir> <version> <target>..."; manifest "$@" ;;
  check) [ $# -ge 4 ] || die "usage: check <manifest> <dir> <version> <target>..."; check "$@" ;;
  *) die "usage: remote-cli.sh targets|archive|manifest|check ..." ;;
esac
