import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { canonical, directoryName } from "./paths.js"
import { denyPortLines, quote } from "./profile.js"

/**
 * The API boundary: what keeps an agent's processes away from molly's own server. See docs/molly/security-boundary.md.
 *
 * Layer 1 is a secret the agent cannot read: the server creates it at every launch, keeps it in memory and in its
 * registration file, and no child inherits it. Layer 2, in this file, is a Seatbelt rule that stops agent processes from
 * connecting to the server's port at all. Neither depends on the shell regexes in `extensions-store.ts` and `links.ts`.
 */

/** Variables that carry the server's credential or address. They are never passed on to a child process. */
export const BOUNDARY_ENV = [
  "OPENCODE_PASSWORD",
  "OPENCODE_SERVER_PASSWORD",
  "OPENCODE_SERVER_USERNAME",
  // The address of a server is as much a pointer to the API as the credential is the key to it. Nothing sets these in
  // molly today; they are here so that a launcher or a future setting cannot hand one to an agent's process.
  "OPENCODE_SERVER_URL",
  "OPENCODE_SERVER_HOST",
  "OPENCODE_SERVER_PORT",
  "OPENCODE_URL",
  "OPENCODE_HOST",
  "OPENCODE_PORT",
] as const

/** `env` without the server's credential. The input is not changed. */
export function scrubBoundaryEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> {
  const copy = { ...env }
  for (const name of BOUNDARY_ENV) delete copy[name]
  return copy
}

/**
 * For a spawner that merges the host environment itself (`extendEnv`): an `undefined` value removes the variable from
 * that merge, so the credential is dropped on the side that actually runs the process.
 */
export function boundaryUnset(): Record<string, undefined> {
  return Object.fromEntries(BOUNDARY_ENV.map((name) => [name, undefined]))
}

/**
 * Where the running server publishes its own ports. The server (`packages/cli/src/server-process.ts`) writes this key
 * and does not import this package, so the key is a global symbol, not an import.
 */
export const SERVER_PORTS_KEY: symbol = Symbol.for("molly.boundary.serverPorts")

export function publishedPorts(): number[] {
  const value = (globalThis as Record<symbol, unknown>)[SERVER_PORTS_KEY]
  return value instanceof Set ? [...value].filter((port): port is number => Number.isInteger(port)) : []
}

/** The port of a registration, only while the process that wrote it is alive: a stale file does not close a port. */
const registrationPort = (text: string): number | undefined => {
  try {
    const info = JSON.parse(text) as { url?: unknown; pid?: unknown }
    const port = typeof info.url === "string" ? Number(URL.parse(info.url)?.port) : NaN
    if (!Number.isInteger(port) || port <= 0 || port >= 65536) return undefined
    if (typeof info.pid !== "number" || !Number.isInteger(info.pid) || info.pid <= 0) return undefined
    try {
      process.kill(info.pid, 0)
    } catch (error) {
      // EPERM: the process exists and belongs to someone else, which still counts as alive.
      if ((error as NodeJS.ErrnoException).code !== "EPERM") return undefined
    }
    return port
  } catch {
    return undefined
  }
}

export interface PathEnv {
  readonly env: Record<string, string | undefined>
  readonly home: string
  /** `MOLLY_HOME`. */
  readonly data: string
}

/** The state directories a server registers itself in (`service*.json`): one per server directory name. */
function stateDirs({ env, home }: Pick<PathEnv, "env" | "home">): string[] {
  const names = [...new Set(["opencode", directoryName(env)])]
  return names.map((name) => path.join(env.XDG_STATE_HOME || path.join(home, ".local/state"), name))
}

/**
 * Every port the sandbox must keep agent processes away from: the ones this server published, and the ones in the
 * registration files of live servers of this user (another channel's service answers to the same trust gates).
 */
export function serverPorts(input: Pick<PathEnv, "env" | "home">): number[] {
  const ports = new Set<number>([...publishedPorts(), ...registeredPorts(input)])
  return [...ports].sort((a, b) => a - b)
}

/** The ports in the registration files of live servers. Reads the state directories; callers on a hot path cache it. */
export function registeredPorts(input: Pick<PathEnv, "env" | "home">): number[] {
  const ports = new Set<number>()
  for (const dir of stateDirs(input)) {
    let names: string[] = []
    try {
      names = readdirSync(dir).filter((name) => /^service(-.+)?\.json$/.test(name))
    } catch {
      continue
    }
    for (const name of names) {
      try {
        const port = registrationPort(readFileSync(path.join(dir, name), "utf8"))
        if (port !== undefined) ports.add(port)
      } catch {}
    }
  }
  return [...ports]
}

/**
 * The harness's own state, wherever XDG points it. Both `opencode` and the name the server was told to use
 * (`OPENCODE_DIR_NAME`): a molly server keeps its secrets under `molly`, and leaving the other name on the list costs
 * nothing.
 */
export function harnessPaths({ env, home, data }: PathEnv): string[] {
  const names = [...new Set(["opencode", directoryName(env)])]
  const under = (variable: string, fallback: string, name: string) =>
    path.join(env[variable] || path.join(home, fallback), name)

  // File names depend on the channel the CLI was built for: `service.json` and `opencode.db` for releases,
  // `service-<channel>.json` and `opencode-<channel>.db` (with `-wal` and `-shm`) for a branch build, and `OPENCODE_DB`
  // can name the database anywhere. List what is there instead of guessing the names.
  const listed = (dir: string, pattern: RegExp) => {
    try {
      return readdirSync(dir)
        .filter((name) => pattern.test(name))
        .map((name) => path.join(dir, name))
    } catch {
      return []
    }
  }
  const database = env.OPENCODE_DB && path.isAbsolute(env.OPENCODE_DB) ? [env.OPENCODE_DB] : []

  return [
    // All of MOLLY_HOME (memory, decisions, config): commands have no business reading it, and the plugin's own
    // files stay in reach of the harness, which is not sandboxed.
    data,
    ...names.flatMap((name) => {
      const dataDir = under("XDG_DATA_HOME", ".local/share", name)
      const configDir = under("XDG_CONFIG_HOME", ".config", name)

      return [
        // The credential database and auth file, not the directory: worktrees and shell output live under it.
        ...["opencode.db", "opencode.db-wal", "opencode.db-shm", "auth.json"].map((file) => path.join(dataDir, file)),
        ...listed(dataDir, /^opencode(-.+)?\.db(-wal|-shm)?$/),
        // The state directory holds the registration file, and with it this launch's server secret.
        under("XDG_STATE_HOME", ".local/state", name),
        // `service.json` here holds the server password when a port or password was configured.
        ...["service.json", "secrets", "opencode.json", "opencode.jsonc"].map((file) => path.join(configDir, file)),
        ...listed(configDir, /^service(-.+)?\.json$/),
      ]
    }),
    ...database.flatMap((file) => [file, `${file}-wal`, `${file}-shm`]),
    ...(env.OPENCODE_CONFIG_DIR ? [path.join(env.OPENCODE_CONFIG_DIR, "secrets")] : []),
  ]
}

export interface BoundaryProfileInput {
  /** Harness files and directories the process may not read. */
  readonly denyRead: readonly string[]
  readonly ports: readonly number[]
}

/**
 * A minimal profile for processes the server starts that are not shell commands (MCP servers): everything is allowed
 * except reading or writing the harness's own state and connecting to the server. The user's `denyRead` is not applied, because an
 * MCP server may need its own tokens; the harness is what it must not reach.
 */
export function boundaryProfile(input: BoundaryProfileInput): string {
  const lines = ["(version 1)", ";; Generated by molly-sandbox (API boundary). Do not edit.", "(allow default)"]
  for (const item of new Set(input.denyRead.map((value) => canonical(value)))) {
    lines.push(`(deny file-read* (subpath ${quote(item)}))`)
    // A process that can write there approves its own trust requests (`$MOLLY_HOME/links`), turns the sandbox off
    // (`$MOLLY_HOME/sandbox/config.json`) or plants a service config that opens `opencode://` at the next start.
    lines.push(`(deny file-write* (subpath ${quote(item)}))`)
  }
  lines.push(...denyPortLines(input.ports))
  return lines.join("\n") + "\n"
}

export interface Wrapped {
  readonly command: string
  readonly args: readonly string[]
  readonly wrapped: boolean
}

/**
 * Starts `command` under the boundary profile (`sandbox-exec -p`). On a platform without Seatbelt, or when there is no
 * `sandbox-exec`, the command is returned as it was and `wrapped` is false: the caller decides what that means.
 */
export function wrapCommand(
  command: string,
  args: readonly string[],
  input: BoundaryProfileInput & { readonly platform?: NodeJS.Platform },
): Wrapped {
  if ((input.platform ?? process.platform) !== "darwin") return { command, args, wrapped: false }
  return { command: "/usr/bin/sandbox-exec", args: ["-p", boundaryProfile(input), command, ...args], wrapped: true }
}

/**
 * Whether `port` is one the boundary closes. Used by code that runs in the server's own process, such as Code Mode's
 * `fetch` and the `webfetch` tool, where a Seatbelt rule cannot apply: any host on that port is refused, the same as the
 * profile does.
 */
export function isServerPort(port: number, input: Pick<PathEnv, "env" | "home">): boolean {
  return serverPorts(input).includes(port)
}
