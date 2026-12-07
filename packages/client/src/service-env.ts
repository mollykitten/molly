// molly: the settings a packaged Molly gives its background service (privacy defaults: no free models, Molly's request
// identity). A service that outlives the app keeps the environment it started with, so one started by an older build
// would go on running without them. The service registers its version with this suffix, and the app expects the same
// suffix, so `Service.ensure` replaces a service whose settings differ exactly as it replaces one of another version.

const keys = ["OPENCODE_BRAND", "OPENCODE_DISABLE_FREE_MODELS"] as const

/** `+brand-molly.disable-free-models-1` for the settings that are set, `""` for none: semver build metadata. */
export function envFingerprint(env: Readonly<Record<string, string | undefined>>) {
  const parts = keys.flatMap((key) => {
    const value = env[key]
    if (!value) return []

    return [`${key.replace(/^OPENCODE_/, "").toLowerCase().replaceAll("_", "-")}-${value.toLowerCase().replace(/[^a-z0-9-]/g, "-")}`]
  })

  return parts.length === 0 ? "" : `+${parts.join(".")}`
}

/** A registered version without the fingerprint: the CLI's own version, which names its staged copy on disk. */
export function withoutEnvFingerprint(version: string) {
  const marker = version.indexOf("+")

  return marker === -1 ? version : version.slice(0, marker)
}

/** The fingerprint a registered version carries (`+brand-molly.disable-free-models-1`), `""` when it has none. */
export function fingerprintOf(version: string) {
  const marker = version.indexOf("+")

  return marker === -1 ? "" : version.slice(marker)
}
