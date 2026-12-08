// The one place that says who the packaged Molly app is. Everything that has to differ from an installed OpenCode.app
// (bundle id, user data directory, protocol, update feed, server data) reads from here, so a side-by-side install
// never shares data, sessions or deep links with it. Keep this file free of imports: `electron-builder.config.ts`
// (run by Bun) and the Electron main process both load it.
//
// Not renamed on purpose: package names (`@opencode/*`), the `opencode` binary, `OPENCODE_*` variables. See CLAUDE.md.

export type MollyChannel = "local" | "dev" | "beta" | "prod"

export const MOLLY_IDENTITY = {
  /**
   * Bundle id of the release build, under the kitten.software domain Molly owns. Electron's user data directory is
   * `appData/<appId>`, so it is separate too. It was `ai.molly.desktop` before; `main/molly-user-data-migration.ts`
   * copies that directory over on the first start.
   */
  appId: "software.kitten.molly",
  /** Display and product name of the release build. */
  productName: "Molly",
  /** URL scheme the app registers: `molly://...`. OpenCode keeps `opencode://`. */
  scheme: "molly",
  /** Name shown by the OS for the protocol registration. */
  protocolName: "Molly",
  /** The directory name under the XDG roots for the server's data, config, cache and state. OpenCode's is `opencode`. */
  directoryName: "molly",
  /**
   * Where the packaged app looks for updates: the GitHub Releases of mollykitten/molly, read by electron-updater from
   * the `app-update.yml` electron-builder writes from this. Only the prod channel has a feed; dev and beta builds ship
   * none. A draft release is invisible to clients until it is published, and the bundled CLI never checks upstream.
   */
  updateFeed: { provider: "github", owner: "mollykitten", repo: "molly" },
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

/** `software.kitten.molly` for releases, `software.kitten.molly.dev` and `.beta` for the preview channels. */
export function mollyAppId(channel: MollyChannel) {
  return `${MOLLY_IDENTITY.appId}${suffixes[channel]}`
}

/** `Molly` for releases, `Molly Dev` and `Molly Beta` for the preview channels. */
export function mollyProductName(channel: MollyChannel) {
  return `${MOLLY_IDENTITY.productName}${labels[channel]}`
}

/**
 * What the packaged app sets for itself and the server it starts. `OPENCODE_DIR_NAME` makes the server (and the client
 * code in the main process) use `molly` directories under the user's own XDG roots (`~/.local/share/molly`,
 * `~/.config/molly`, `~/.local/state/molly`, `~/.cache/molly`). Without it the server would use `opencode`, which an
 * installed OpenCode.app shares, and would adopt (and replace) that app's running background service through the
 * registration file in the state directory. The XDG variables themselves are not touched, so shells, `gh` and git in
 * the app see the user's real configuration.
 */
export function mollyServiceEnv() {
  return {
    OPENCODE_DIR_NAME: MOLLY_IDENTITY.directoryName,
    // The bundled CLI would check upstream's release feed. It updates with the app, which reads MOLLY_IDENTITY.updateFeed.
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    // No free models and no public key: without this the server switches the `opencode` provider on with
    // `apiKey: "public"` and sends prompts to opencode.ai's Zen. A user can still connect Zen with their own key.
    OPENCODE_DISABLE_FREE_MODELS: "1",
    // Tells the server to identify itself to model providers as Molly (user agent, referer, session headers).
    OPENCODE_BRAND: "molly",
  } as const
}

// Variables of the Claude Code or Claude Desktop session Molly may have been started from. The service would hand them on
// to the Claude Agent subprocess (its session id, messaging token, entrypoint label, SDK parent), which then acts as that
// session. `CLAUDE_CODE_USE_*` (the cloud switches) are not here: they and the `ANTHROPIC_*` settings are the user's own
// routing, which the server keeps out of Claude Agent unless the user turns on `useEnvironment`, and warns about. The same
// rule as `hostEnv` in packages/core/src/plugin/provider/claude-agent/claude/query-options.ts; docs/molly/claude-agent.md.
const HOST_SESSION_PREFIXES = ["CLAUDE_CODE_", "CLAUDE_AGENT_SDK_", "CLAUDE_PREVIEW_"]

const HOST_SESSION_NAMES = ["CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT"]

/** Whether `name` belongs to another Claude Code or Claude Desktop session. */
export function isHostSessionVariable(name: string) {
  if (HOST_SESSION_NAMES.includes(name)) return true

  return !name.startsWith("CLAUDE_CODE_USE_") && HOST_SESSION_PREFIXES.some((prefix) => name.startsWith(prefix))
}

/** Removes the host session's variables from `env` (the process environment the service will inherit); returns the names removed. */
export function dropHostSession(env: Record<string, string | undefined>) {
  const dropped = Object.keys(env).filter(isHostSessionVariable)

  for (const name of dropped) delete env[name]

  return dropped
}

/** The server's config directory, by the same rule as `roots()` in `packages/util/src/global-roots.ts`. */
export function mollyConfigDir(
  env: Record<string, string | undefined>,
  home: string,
  join: (...parts: string[]) => string,
) {
  return join(env.XDG_CONFIG_HOME || join(home, ".config"), MOLLY_IDENTITY.directoryName)
}

/**
 * The directory name the server will use under the XDG roots for this environment: `OPENCODE_DIR_NAME` when it is a
 * plain name, else `opencode`. Same rule as `directoryName()` in `packages/util/src/global.ts`.
 */
export function serverDirectoryName(env: Record<string, string | undefined>) {
  const value = env.OPENCODE_DIR_NAME

  return value && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) ? value : "opencode"
}
