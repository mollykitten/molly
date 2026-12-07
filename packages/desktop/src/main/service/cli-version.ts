import { envFingerprint, fingerprintOf, withoutEnvFingerprint } from "@opencode/client/service-env"

export function parseCliVersion(output: string) {
  const marker = output.lastIndexOf(" v")
  const version = marker === -1 ? output : output.slice(marker + 2)

  if (!version) throw new Error("V2 CLI did not provide a version")

  return version
}

/**
 * What a registered service must be to be the one this app runs against. The probe, `Service.ensure` and the look at the
 * service that is already running all ask the same `meetsRequirement`.
 *
 * - `exact`: the CLI's version plus the environment fingerprint, for a release or an isolated build.
 * - no `exact` (a Beta that shares its registration with the release, or a reconnect): any CLI version, but still
 *   the fingerprint of the privacy settings this app gives its service. A service started without them must not serve a
 *   window that expects them.
 */
export type ServiceRequirement = {
  readonly fingerprint: string
  readonly exact: string | undefined
}

export function serviceRequirement(input: {
  readonly channel: "local" | "dev" | "beta" | "prod"
  readonly isolated?: boolean
  readonly mode: "initial" | "reconnect"
  readonly version: string
  /** The environment the server will start with; its privacy settings are part of the version it must register. */
  readonly env?: Readonly<Record<string, string | undefined>>
}): ServiceRequirement {
  const fingerprint = envFingerprint(input.env ?? {})
  const anyVersion = input.mode === "reconnect" || (input.channel === "beta" && !input.isolated)

  return { fingerprint, exact: anyVersion ? undefined : input.version + fingerprint }
}

export function meetsRequirement(requirement: ServiceRequirement, registered: string | undefined) {
  if (registered === undefined) return false

  if (requirement.exact !== undefined) return registered === requirement.exact

  return fingerprintOf(registered) === requirement.fingerprint
}

/**
 * Why a registered service does not meet the requirement: it runs another CLI, or the same one with other privacy
 * settings (the one a notice can say to the user in plain words).
 */
export function mismatchKind(requirement: ServiceRequirement, registered: string | undefined) {
  if (registered === undefined) return "version" as const

  if (fingerprintOf(registered) === requirement.fingerprint) return "version" as const

  if (requirement.exact === undefined) return "settings" as const

  return withoutEnvFingerprint(registered) === withoutEnvFingerprint(requirement.exact)
    ? ("settings" as const)
    : ("version" as const)
}

// Retrying on timeout can also replace a server stuck in a migration longer than 120 s. The replacement passes the same
// guard as any other, so a service that cannot say whether it is idle waits for the user's restart.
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
