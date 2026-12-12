import { Effect, Option, Schema } from "effect"
import { withoutEnvFingerprint } from "@opencode/client/service-env"
import type { CliArchive, CliRemote } from "@opencode/plugin/gui/main"
import { parseTarget, runSsh, sshArgs, SshFailure } from "./command"
import {
  acceptsRegistration,
  archiveFor,
  checksumFailure,
  discardScript,
  discoverScript,
  installScript,
  parseInstall,
  parseUpload,
  probeScript,
  readArchive,
  startScript,
  uploadCommand,
  uploadScript,
  versionScript,
} from "./molly-remote"
import { RemoteCli } from "./remote-cli"

const Registration = Schema.fromJsonString(
  Schema.Struct({
    url: Schema.String,
    password: Schema.String,
    version: Schema.String,
    pid: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
)

export function parseRegistration(output: string) {
  const status = output
    .split(/\r?\n/)
    .findLast((line) => line.startsWith("OPENCODE_SSH_STATUS="))
    ?.slice("OPENCODE_SSH_STATUS=".length)

  if (!status) return undefined

  for (const match of output.matchAll(
    /OPENCODE_SSH_REGISTRATION_BEGIN\r?\n([\s\S]*?)\r?\nOPENCODE_SSH_REGISTRATION_END/g,
  )) {
    const result = Schema.decodeUnknownOption(Registration)(match[1])

    if (Option.isSome(result) && result.value.url === status) return result.value
  }

  return undefined
}

function connectionAddress(address: string, password: string) {
  const url = new URL(address)

  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "0.0.0.0", "[::]", "[::1]"].includes(url.hostname))
    throw new SshFailure("service")

  return {
    host: url.hostname === "[::1]" ? "[::1]" : "127.0.0.1",
    port: Number(url.port || 80),
    password,
  }
}

export const bootstrap = Effect.fn("Ssh.bootstrap")(function* (input: {
  target: ReturnType<typeof parseTarget>
  remote: CliRemote | undefined
  development?: boolean
  env: NodeJS.ProcessEnv
  replace?: boolean
}) {
  const remote = input.remote
  const manifest = remote?.manifest

  if (!remote || !manifest)
    return yield* Effect.fail(
      new SshFailure("unpublished", remote?.unavailable ?? "This build of Molly has no remote CLI."),
    )

  const run = (script: string) =>
    runSsh({
      args: [...sshArgs(input.target), input.target.host, "sh -l -s"],
      env: input.env,
      stdin: script,
    })

  const accepts = (registered: string) =>
    acceptsRegistration({
      registered,
      version: manifest.version,
      env: remote.env,
      development: input.development,
    })

  const incompatible = (registered: string) => new SshFailure("version", withoutEnvFingerprint(registered))

  const connection = (registration: { url: string; password: string }) =>
    Effect.try({ try: () => connectionAddress(registration.url, registration.password), catch: SshFailure.from })

  const registered = parseRegistration(yield* run(discoverScript(remote.env, manifest.version)))

  if (registered && accepts(registered.version)) return yield* connection(registered)

  if (registered && !input.replace) return yield* Effect.fail(incompatible(registered.version))

  const staged = RemoteCli.parseVersion(yield* run(versionScript(remote.env, manifest.version))) === manifest.version

  if (!staged) {
    const output = yield* run(probeScript(remote.env)).pipe(Effect.mapError(() => new SshFailure("platform")))

    const target = output
      .split(/\r?\n/)
      .findLast((line) => line.startsWith("OPENCODE_REMOTE_TARGET="))
      ?.split("=")[1]

    const found = yield* Effect.try({ try: () => archiveFor(manifest, target ?? ""), catch: SshFailure.from })

    yield* install({ ...input, remote, version: manifest.version, ...found })
  }

  const registration = parseRegistration(
    yield* run(startScript({ env: remote.env, port: remote.port, version: manifest.version, replace: input.replace })),
  )

  if (!registration) return yield* Effect.fail(new SshFailure("service"))

  if (!accepts(registration.version)) return yield* Effect.fail(incompatible(registration.version))

  return yield* connection(registration)
})

/** The machine downloads and verifies the archive itself; when it cannot, the desktop sends it over SSH. */
const install = Effect.fnUntraced(function* (input: {
  target: ReturnType<typeof parseTarget>
  env: NodeJS.ProcessEnv
  remote: CliRemote
  version: string
  archive: CliArchive
  url: string
}) {
  const options = { env: input.remote.env, version: input.version }
  const sha256 = input.archive.sha256

  const exec = (command: string, stdin: string | Uint8Array) =>
    runSsh({ args: [...sshArgs(input.target), input.target.host, command], env: input.env, stdin }).pipe(
      Effect.mapError((error) => (error.code === "ssh-missing" ? error : new SshFailure("install", error.message))),
    )

  if (!input.remote.directory) {
    const outcome = parseInstall(
      yield* exec("sh -l -s", installScript({ ...options, source: { type: "download", url: input.url, sha256 } })),
    )

    if (outcome?.type === "installed") return

    if (outcome?.type === "checksum") return yield* Effect.fail(checksumFailure(input.archive, outcome.actual))

    if (!outcome) return yield* Effect.fail(new SshFailure("install"))
  }

  const bytes = yield* readArchive(input.remote, input.archive, input.url)

  const directory = parseUpload(yield* exec("sh -l -s", uploadScript({ ...options, sha256 })))

  if (!directory) return yield* Effect.fail(new SshFailure("install"))

  const outcome = parseInstall(
    yield* exec(uploadCommand(directory), bytes).pipe(
      Effect.tapError(() => exec("sh -l -s", discardScript(options.env, directory)).pipe(Effect.ignore)),
    ),
  )

  if (outcome?.type === "checksum") return yield* Effect.fail(checksumFailure(input.archive, outcome.actual))

  if (outcome?.type !== "installed") return yield* Effect.fail(new SshFailure("install"))
})
