// molly: what an SSH machine installs. The release build ships `remote-cli.json` in the app's resources; because the app
// is signed, the sha256 in it pins the archive the remote machine runs. See docs/molly/ssh.md.

import { readFileSync } from "node:fs"
import path from "node:path"
import { Result, Schema } from "effect"
import type { CliRemote } from "@opencode/plugin/gui/main"
import { MOLLY_IDENTITY, mollyServiceEnv } from "../../shared/molly-identity"

export const REMOTE_CLI_MANIFEST = "remote-cli.json"

/** A local directory with the manifest and the archives, honoured only by an app that is not packaged. */
export const REMOTE_CLI_DIR_VARIABLE = "OPENCODE_DESKTOP_REMOTE_CLI_DIR"

const Archive = Schema.Struct({
  file: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]*\.tgz$/)),
  sha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  size: Schema.Int.check(Schema.isGreaterThan(0)),
})

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String.check(Schema.isPattern(/^[0-9][A-Za-z0-9.-]*$/)),
    baseUrl: Schema.String.check(Schema.makeFilter(isReleaseDirectory)),
    targets: Schema.Record(Schema.String, Archive),
  }),
)

const decode = Schema.decodeUnknownResult(Manifest)

/** `https://github.com/…/`: the archive names are appended to it. */
function isReleaseDirectory(value: string) {
  const url = URL.parse(value)

  return (
    url !== null &&
    url.href === value &&
    url.protocol === "https:" &&
    url.hostname === "github.com" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === "" &&
    url.pathname.endsWith("/")
  )
}

/**
 * What `ctx.cli.remote` carries. A missing or invalid manifest never fails the app: it is reported in `unavailable`,
 * which an SSH connection shows.
 */
export function loadRemoteCli(input: {
  readonly packaged: boolean
  readonly resourcesPath: string
  /** The bundled CLI's version; a packaged app's manifest must name the same one. */
  readonly version: string
  readonly env: Readonly<Record<string, string | undefined>>
}): CliRemote {
  const base = { env: mollyServiceEnv(), port: MOLLY_IDENTITY.servicePort }
  const directory = input.packaged ? undefined : input.env[REMOTE_CLI_DIR_VARIABLE]

  if (!input.packaged && !directory)
    return {
      ...base,
      unavailable: `A development build has no remote CLI. Set ${REMOTE_CLI_DIR_VARIABLE} to a directory with ${REMOTE_CLI_MANIFEST} and its archives.`,
    }

  const file = path.join(directory ?? input.resourcesPath, REMOTE_CLI_MANIFEST)
  const text = Result.try(() => readFileSync(file, "utf8"))

  if (Result.isFailure(text)) return { ...base, unavailable: `Cannot read ${file}: ${String(text.failure)}` }

  const manifest = decode(text.success)

  if (Result.isFailure(manifest))
    return { ...base, unavailable: `${file} is not a valid remote CLI manifest: ${manifest.failure.message}` }

  if (input.packaged && manifest.success.version !== input.version)
    return {
      ...base,
      unavailable: `${file} is for version ${manifest.success.version}, but this app is ${input.version}.`,
    }

  return { ...base, manifest: manifest.success, directory: directory ? path.resolve(directory) : undefined }
}
