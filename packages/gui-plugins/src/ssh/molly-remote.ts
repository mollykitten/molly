// molly: what runs on an SSH machine. It installs and runs Molly's own CLI, in `~/.molly/remote/<version>`, and never
// looks at an OpenCode that is already there: not on PATH, not in `~/.opencode`, not its service. `remote-cli.ts` keeps
// upstream's platform probe and version helpers. See docs/molly/ssh.md.

import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { HttpClient } from "effect/http"
import { envFingerprint, fingerprintOf } from "@opencode/client/service-env"
import type { CliArchive, CliManifest, CliRemote } from "@opencode/plugin/gui/main"
import { quote, SshFailure } from "./command"
import { RemoteCli } from "./remote-cli"

/** How one install script ended; anything else it did is a failed command. */
export type InstallOutcome =
  | { readonly type: "installed" }
  /** The machine cannot download or hash the archive: the desktop sends it over SSH instead. */
  | { readonly type: "upload" }
  | { readonly type: "checksum"; readonly actual: string }

/** Where the archive comes from: the release, or stdin after the desktop verified it. */
export type InstallSource =
  | { readonly type: "download"; readonly url: string; readonly sha256: string }
  | { readonly type: "stdin"; readonly sha256: string }

/** A registered service is this app's when it runs this version with this app's settings; development takes any version. */
export function acceptsRegistration(input: {
  readonly registered: string
  readonly version: string
  readonly env: Readonly<Record<string, string>>
  readonly development?: boolean
}) {
  const fingerprint = envFingerprint(input.env)

  if (input.development) return fingerprintOf(input.registered) === fingerprint

  return input.registered === input.version + fingerprint
}

/** A remote shell expression, to be used inside double quotes. */
export function binaryPath(version: string) {
  return `$HOME/.molly/remote/${RemoteCli.requireVersion(version)}/opencode`
}

/**
 * Every script starts with the settings the app gives its own service and no other `OPENCODE_*`: what a profile on the
 * machine sets for an OpenCode there would reconfigure Molly's service. `awk` lists the names, so a value of several
 * lines is not read as more variables.
 */
function preamble(env: Readonly<Record<string, string>>) {
  const exports = Object.entries(env).map(([name, value]) => {
    if (!/^[A-Z][A-Z0-9_]*$/.test(name)) throw new SshFailure("input", name)

    return `export ${name}=${quote(value)}`
  })

  return `set -eu
molly_inherited=$(awk 'BEGIN { for (name in ENVIRON) if (name ~ /^OPENCODE_[A-Za-z0-9_]*$/) print name }')
for molly_name in $molly_inherited; do unset "$molly_name"; done
${exports.join("\n")}
`
}

/** The directory the remote service uses under the XDG roots. */
function directoryName(env: Readonly<Record<string, string>>) {
  const name = env.OPENCODE_DIR_NAME

  // Never `opencode`: that is where an OpenCode on the same machine registers its service.
  if (!name || name === "opencode" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name))
    throw new SshFailure("input", "OPENCODE_DIR_NAME")

  return name
}

// The registration is the service's whole private discovery contract; `parseRegistration` reads these markers, and
// `commandFailureDetail` keeps what is between them out of error messages.
function registrationScript(env: Readonly<Record<string, string>>) {
  return `status=$("$cli" service status) || exit 0
if [ "$status" = stopped ]; then exit 0; fi
printf 'OPENCODE_SSH_STATUS=%s\\n' "$status"
for file in "\${XDG_STATE_HOME:-$HOME/.local/state}"/${directoryName(env)}/service*.json; do
  if [ ! -f "$file" ]; then continue; fi
  printf 'OPENCODE_SSH_REGISTRATION_BEGIN\\n'
  cat "$file"
  printf '\\nOPENCODE_SSH_REGISTRATION_END\\n'
done
`
}

export function discoverScript(env: Readonly<Record<string, string>>, version: string) {
  return `${preamble(env)}cli="${binaryPath(version)}"
if [ ! -x "$cli" ]; then
  cli=""
  for binary in "$HOME"/.molly/remote/*/opencode; do
    if [ -x "$binary" ]; then cli="$binary"; fi
  done
fi
if [ -z "$cli" ]; then exit 0; fi
${registrationScript(env)}`
}

// Marked like every other answer, because a profile on the machine may print before it.
export function versionScript(env: Readonly<Record<string, string>>, version: string) {
  const binary = `"${binaryPath(version)}"`

  return `${preamble(env)}if [ -x ${binary} ]; then ${binary} --version 2>/dev/null | awk 'NF { print "MOLLY_VERSION=" $0 }'; fi
`
}

export function parseVersion(output: string) {
  const line = output
    .split(/\r?\n/)
    .findLast((line) => line.startsWith("MOLLY_VERSION="))
    ?.slice("MOLLY_VERSION=".length)
    .trim()

  if (!line) return null
  const marker = line.lastIndexOf(" v")

  return marker === -1 ? line : line.slice(marker + 2)
}

export function probeScript(env: Readonly<Record<string, string>>) {
  return preamble(env) + RemoteCli.probeScript
}

// The CLI's own default port is OpenCode's. A config that exists is the user's and is never changed.
export function startScript(input: {
  readonly env: Readonly<Record<string, string>>
  readonly port: number
  readonly version: string
  readonly replace?: boolean
}) {
  if (!Number.isInteger(input.port) || input.port < 1024 || input.port > 64_000)
    throw new SshFailure("input", String(input.port))

  return `${preamble(input.env)}cli="${binaryPath(input.version)}"
config="\${XDG_CONFIG_HOME:-$HOME/.config}/${directoryName(input.env)}/service.json"
if [ ! -e "$config" ] && [ ! -L "$config" ]; then
  uid=$(id -u)
  (umask 077 && mkdir -p "$(dirname "$config")" && set -C && printf '{"port": %s}\\n' "$((${input.port} + uid % 997))" > "$config") || [ -f "$config" ]
fi
"$cli" service ${input.replace ? "restart" : "start"}
${registrationScript(input.env)}`
}

const hashScript = `molly_has_sha256() {
  command -v sha256sum >/dev/null 2>&1 || command -v shasum >/dev/null 2>&1 || command -v openssl >/dev/null 2>&1
}
molly_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum < "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 < "$1" | awk '{print $1}'
  else openssl dgst -sha256 < "$1" | awk '{print $NF}'
  fi
}`

// The checksum is compared before anything is unpacked or run, on both paths.
export function installScript(input: {
  readonly env: Readonly<Record<string, string>>
  readonly version: string
  readonly source: InstallSource
}) {
  const version = RemoteCli.requireVersion(input.version)
  const source = input.source

  if (!/^[0-9a-f]{64}$/.test(source.sha256)) throw new SshFailure("install", source.sha256)

  const verify = `actual=$(molly_sha256 "$stage/archive.tgz")
if [ -z "$actual" ]; then echo "Could not compute the archive's sha256" >&2; exit 1; fi
if [ "$actual" != ${quote(source.sha256)} ]; then
  printf 'MOLLY_INSTALL=checksum %s\\n' "$actual"
  exit 0
fi`

  return `${preamble(input.env)}umask 077
destination="${binaryPath(version)}"
${hashScript}
${
  source.type === "download"
    ? `if ! molly_has_sha256 || { ! command -v curl >/dev/null 2>&1 && ! command -v wget >/dev/null 2>&1; }; then
  printf 'MOLLY_INSTALL=upload\\n'
  exit 0
fi
`
    : ""
}mkdir -p "$(dirname "$destination")"
${
  source.type === "download"
    ? `stage=$(mktemp -d "$(dirname "$destination")/.install-XXXXXX")`
    : `# The directory the script was put into, see \`uploadScript\`.
stage=$(dirname "$0")
case "$stage" in */.molly/remote/.upload-*) ;; *) exit 1 ;; esac`
}
trap 'rm -rf "$stage"' EXIT
${
  source.type === "download"
    ? `url=${quote(source.url)}
if command -v curl >/dev/null 2>&1; then
  curl -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 180 "$url" -o "$stage/archive.tgz" || { printf 'MOLLY_INSTALL=upload\\n'; exit 0; }
else
  wget -T 180 -O "$stage/archive.tgz" "$url" || { printf 'MOLLY_INSTALL=upload\\n'; exit 0; }
fi
${verify}`
    : `cat > "$stage/archive.tgz"
# The desktop verified these bytes before sending them; a machine with a sha256 tool checks them again.
if molly_has_sha256; then
${verify}
else
  printf 'MOLLY_VERIFIED=desktop\\n'
fi`
}
tar -xzf "$stage/archive.tgz" -C "$stage"
chmod 755 "$stage/package/bin/opencode"
test "$("$stage/package/bin/opencode" --version | awk '{print $NF}' | sed 's/^v//')" = ${quote(version)}
mv -f "$stage/package/bin/opencode" "$destination"
printf 'MOLLY_INSTALL=installed\\n'
`
}

// The archive is the upload's stdin, so the script has to be on the machine first. `ssh` hands the remote command to
// the login shell, and csh refuses a newline inside quotes: the command that runs the script is one line.
export function uploadScript(input: {
  readonly env: Readonly<Record<string, string>>
  readonly version: string
  readonly sha256: string
}) {
  const script = installScript({ ...input, source: { type: "stdin", sha256: input.sha256 } })

  if (script.split("\n").includes("MOLLY_SCRIPT")) throw new SshFailure("install", "MOLLY_SCRIPT")

  return `${preamble(input.env)}umask 077
mkdir -p "$HOME/.molly/remote"
directory=$(mktemp -d "$HOME/.molly/remote/.upload-XXXXXX")
trap 'rm -rf "$directory"' EXIT
cat > "$directory/install.sh" <<'MOLLY_SCRIPT'
${script}MOLLY_SCRIPT
trap - EXIT
printf 'MOLLY_UPLOAD=%s\\n' "\${directory##*/}"
`
}

/** The name `uploadScript` printed. Anything else than what `mktemp` makes is not used in a command. */
export function parseUpload(output: string) {
  return output
    .split(/\r?\n/)
    .findLast((line) => line.startsWith("MOLLY_UPLOAD="))
    ?.slice("MOLLY_UPLOAD=".length)
    .match(/^\.upload-[A-Za-z0-9]+$/)?.[0]
}

function uploadPath(directory: string) {
  if (parseUpload(`MOLLY_UPLOAD=${directory}`) !== directory) throw new SshFailure("install", directory)

  return `$HOME/.molly/remote/${directory}`
}

export function uploadCommand(directory: string) {
  return `sh "${uploadPath(directory)}/install.sh"`
}

/** The install script removes its own directory; this is for when it never ran. */
export function discardScript(env: Readonly<Record<string, string>>, directory: string) {
  return `${preamble(env)}rm -rf "${uploadPath(directory)}"\n`
}

export function parseInstall(output: string): InstallOutcome | undefined {
  const line = output
    .split(/\r?\n/)
    .findLast((line) => line.startsWith("MOLLY_INSTALL="))
    ?.slice("MOLLY_INSTALL=".length)

  if (line === "installed" || line === "upload") return { type: line }

  if (line?.startsWith("checksum ")) return { type: "checksum", actual: line.slice("checksum ".length) }

  return undefined
}

export function archiveFor(manifest: CliManifest, target: string) {
  const archive = Object.hasOwn(manifest.targets, target) ? manifest.targets[target] : undefined

  if (!archive) throw new SshFailure("platform", target)

  return { archive, url: manifest.baseUrl + archive.file }
}

export function checksumFailure(archive: CliArchive, actual: string) {
  return new SshFailure("install", `Checksum mismatch for ${archive.file}: expected ${archive.sha256}, got ${actual}`)
}

/** The archive's bytes, from the release or the development directory, verified before they are used. */
export const readArchive = Effect.fnUntraced(function* (remote: CliRemote, archive: CliArchive, url: string) {
  const bytes = remote.directory
    ? yield* Effect.tryPromise({
        try: async () => new Uint8Array(await readFile(path.join(remote.directory ?? "", archive.file))),
        catch: (cause) => new SshFailure("unpublished", String(cause)),
      })
    : yield* download(url)

  if (bytes.byteLength !== archive.size)
    return yield* Effect.fail(
      new SshFailure(
        "install",
        `Size mismatch for ${archive.file}: expected ${archive.size} bytes, got ${bytes.byteLength}`,
      ),
    )

  const actual = createHash("sha256").update(bytes).digest("hex")

  if (actual !== archive.sha256) return yield* Effect.fail(checksumFailure(archive, actual))

  return bytes
})

const download = Effect.fnUntraced(
  function* (url: string) {
    const http = yield* HttpClient.HttpClient
    const response = yield* http.get(url)

    if (response.status < 200 || response.status >= 300)
      return yield* Effect.fail(
        new SshFailure(
          response.status === 404 ? "unpublished" : "install",
          JSON.stringify({ url, status: response.status }),
        ),
      )

    return new Uint8Array(yield* response.arrayBuffer)
  },
  Effect.timeout("10 minutes"),
  Effect.mapError((cause) => (cause instanceof SshFailure ? cause : new SshFailure("install", String(cause)))),
)
