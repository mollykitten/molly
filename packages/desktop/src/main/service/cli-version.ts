import { envFingerprint, withoutEnvFingerprint } from "@opencode/client/service-env"

export function parseCliVersion(output: string) {
  const marker = output.lastIndexOf(" v")
  const version = marker === -1 ? output : output.slice(marker + 2)

  if (!version) throw new Error("V2 CLI did not provide a version")

  return version
}

export function serviceVersion(input: {
  readonly channel: "local" | "dev" | "beta" | "prod"
  readonly isolated?: boolean
  readonly mode: "initial" | "reconnect"
  readonly version: string
  /** The environment the server will start with; its privacy settings are part of the version it must register. */
  readonly env?: Readonly<Record<string, string | undefined>>
}) {
  if (input.mode === "reconnect") return undefined

  if (input.channel === "beta" && !input.isolated) return undefined

  return input.version + envFingerprint(input.env ?? {})
}

// Retrying on timeout can also replace a server stuck in a migration longer than 120 s, which is accepted.
export function shouldRetryEnsure(version: string | undefined, message: string) {
  if (version !== undefined) return false

  return (
    message === "Background service failed to start" ||
    message === "Timed out waiting for the background service to start"
  )
}

export function stageName(version: string, arch = process.arch) {
  return `${withoutEnvFingerprint(version)}-${arch}`.replace(/[^a-zA-Z0-9._-]/g, "-")
}

export function keptStages(bundledVersion: string, runningVersion?: string, arch = process.arch) {
  const stages = [stageName(bundledVersion, arch)]
  // The running server registers the CLI's version plus its environment's fingerprint; its stage is named by the CLI's.
  const running = runningVersion && withoutEnvFingerprint(runningVersion)

  if (running && running !== bundledVersion) stages.push(stageName(running, arch))

  return stages
}
