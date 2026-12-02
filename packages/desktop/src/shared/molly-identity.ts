// The one place that says who the packaged Molly app is. Everything that has to differ from an installed OpenCode.app
// (bundle id, user data directory, protocol, update feed, server data) reads from here, so a side-by-side install
// never shares data, sessions or deep links with it. Keep this file free of imports: `electron-builder.config.ts`
// (run by Bun) and the Electron main process both load it.
//
// Not renamed on purpose: package names (`@opencode/*`), the `opencode` binary, `OPENCODE_*` variables. See CLAUDE.md.

export type MollyChannel = "local" | "dev" | "beta" | "prod"

export const MOLLY_IDENTITY = {
  /** Bundle id of the release build. Electron's user data directory is `appData/<appId>`, so it is separate too. */
  appId: "ai.molly.desktop",
  /** Display and product name of the release build. */
  productName: "Molly",
  /** URL scheme the app registers: `molly://...`. OpenCode keeps `opencode://`. */
  scheme: "molly",
  /** Name shown by the OS for the protocol registration. */
  protocolName: "Molly",
  /** Molly has no update feed. The packaged app neither ships `app-update.yml` nor lets the bundled CLI check upstream. */
  autoUpdate: false,
  /**
   * Port of the bundled server's managed service. OpenCode's own service listens on 49374 (49375 for local builds), and
   * a second service on that port fails to start, so Molly would not open while OpenCode.app runs. This one sits below
   * the dynamic range (49152 and up on macOS), where an outgoing connection could be holding it.
   */
  servicePort: 47474,
} as const

export const MOLLY_DEEP_LINK_PREFIX = `${MOLLY_IDENTITY.scheme}://`

const suffixes: Record<MollyChannel, string> = { local: ".dev", dev: ".dev", beta: ".beta", prod: "" }

const labels: Record<MollyChannel, string> = { local: " Dev", dev: " Dev", beta: " Beta", prod: "" }

/** `ai.molly.desktop` for releases, `ai.molly.desktop.dev` and `.beta` for the preview channels. */
export function mollyAppId(channel: MollyChannel) {
  return `${MOLLY_IDENTITY.appId}${suffixes[channel]}`
}

/** `Molly` for releases, `Molly Dev` and `Molly Beta` for the preview channels. */
export function mollyProductName(channel: MollyChannel) {
  return `${MOLLY_IDENTITY.productName}${labels[channel]}`
}

/**
 * Where the packaged app's server keeps its data, config, cache and registration file: one `xdg` directory inside
 * the app's own user data. The server (the bundled `opencode` binary) resolves its directories from these variables,
 * and without them it would use `~/.local/share/opencode` and friends, which an installed OpenCode.app shares, and
 * would adopt (and replace) that app's running background service through the registration file in the state dir.
 */
export function mollyServiceEnv(userData: string, join: (...parts: string[]) => string) {
  const root = join(userData, "xdg")

  return {
    XDG_DATA_HOME: join(root, "data"),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_CACHE_HOME: join(root, "cache"),
    XDG_STATE_HOME: join(root, "state"),
    // The bundled CLI would check upstream's release feed. Molly updates by being rebuilt.
    OPENCODE_DISABLE_AUTOUPDATE: "1",
  } as const
}

/**
 * The service config file's text with `port` set when it has none. `undefined` means leave the file alone: it already
 * has a port, or it is not a JSON object that this could extend.
 */
export function withServicePort(text: string | undefined, port: number) {
  let current: Record<string, unknown> = {}

  if (text !== undefined) {
    try {
      const parsed: unknown = JSON.parse(text)

      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined
      current = parsed as Record<string, unknown>
    } catch {
      return undefined
    }
  }

  if (current.port !== undefined) return undefined

  return JSON.stringify({ ...current, port }, null, 2) + "\n"
}
