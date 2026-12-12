import { readFileSync } from "node:fs"
import path from "node:path"
import { expandHome, mollyHome } from "./paths.js"

export type Mode = "off" | "ask" | "on"
export const MODES: readonly Mode[] = ["off", "ask", "on"]

/**
 * What the user chose for a session, as in Claude Code. It is a different axis from `Mode` above: that one says how the
 * sandbox and an unattended agent behave (`on` = nobody to ask), this one says who answers the question a person would
 * have been asked. The sandbox stays on in every permission mode.
 */
export type PermissionMode = "manual" | "acceptEdits" | "plan" | "auto" | "bypass"
/** In the order Shift+Tab walks them. */
export const PERMISSION_MODES: readonly PermissionMode[] = ["manual", "acceptEdits", "plan", "auto", "bypass"]
export const DEFAULT_PERMISSION_MODE: PermissionMode = "manual"

export const isPermissionMode = (value: unknown): value is PermissionMode =>
  typeof value === "string" && (PERMISSION_MODES as readonly string[]).includes(value)

/** From least to most freedom: Plan changes nothing, Manual asks for everything, Bypass asks for nothing. */
const WIDTH: readonly PermissionMode[] = ["plan", "manual", "acceptEdits", "auto", "bypass"]

/** The mode that gives the agent less freedom. A sub-session never runs wider than the session that started it. */
export const narrower = (a: PermissionMode, b: PermissionMode): PermissionMode => (WIDTH.indexOf(a) <= WIDTH.indexOf(b) ? a : b)

/** The Auto reviewer's settings, from `permissions.auto` in the user's file. */
export interface AutoConfig {
  /** Consecutive declines in one turn after which the user is asked instead. */
  maxDenials: number
  /** The reviewer gets this long to answer; a late answer is an `ask`. */
  timeoutMs: number
  /** `provider/model` that overrides the Models slot. Most users leave it unset and pick the "Auto reviewer" slot. */
  model?: string
}

/** Per-agent overrides. Every field falls back to the top-level value. */
export interface AgentConfig {
  mode?: Mode
  network?: boolean
  /** Extra writable directories, added to the top-level list. */
  writable?: string[]
  /** Extra unreadable paths, added to the top-level list. */
  denyRead?: string[]
}

export interface ClassifierConfig {
  enabled: boolean
  /** Hosts a command may not touch without approval. `*.example.com` wildcards are supported. */
  prodHosts: string[]
  /** What touching a prod host does. */
  prodEffect: "ask" | "deny"
  /** `provider/model` used for gray cases. Without it only the deterministic rules run. */
  model?: string
  timeoutMs: number
}

export interface Config {
  mode: Mode
  /** Whether the user's file set a top-level `mode`. Then it also covers agents that have a built-in default below. */
  modeExplicit: boolean
  network: boolean
  /**
   * The person's consent for a platform with no sandbox backend: run commands there unwrapped instead of refusing them.
   * Not `mode: "off"`: it changes nothing where a backend exists, so a backend that arrives later simply applies.
   */
  runWithoutBackend: boolean
  /**
   * Names of registered remote machines (`name:/path` working directories). Their commands run elsewhere and are not
   * wrapped. Anything else, including `local:` and unknown prefixes, is local and is wrapped.
   */
  remoteMachines: string[]
  /** Lets sandboxed commands use the macOS keychain (for example git's osxkeychain helper). */
  allowKeychain: boolean
  /** Cache directories that stay writable. */
  caches: string[]
  /** Extra writable directories on top of the worktree, the temp dir and `caches`. */
  writable: string[]
  denyRead: string[]
  /** Paths that stay read-only even inside a writable directory. */
  denyWrite: string[]
  /** Unix sockets sandboxed commands may not connect to. `SSH_AUTH_SOCK` is always added. */
  denySockets: string[]
  /** Environment variable names or `*` globs removed from sandboxed commands. */
  scrubEnv: string[]
  agents: Record<string, AgentConfig>
  classifier: ClassifierConfig
  /** The mode a session starts in until the user picks another (`permissions.defaultMode`). */
  defaultPermissionMode: PermissionMode
  auto: AutoConfig
}

/**
 * The built-in mode per agent, the one place for molly's defaults. The brain a person talks to (`molly`, and `build`
 * while it is selectable) runs in `ask`: a blocked command can be allowed once by the user through the approval card.
 * Every role subagent and the upstream subagents run in `on`: nobody is there to answer, so there is no escape and the
 * command fails with the sandbox's own message. An agent that is not listed (a user's own, a worktree executor that
 * runs under some other agent ID) and commands that can't be attributed follow the top-level mode, `ask` unless set.
 *
 * Overridden by the user's `$MOLLY_HOME/sandbox/config.json`: `agents.<id>.mode` wins over everything, and a top-level
 * `mode` the user wrote wins over this table. Project config has no say.
 */
export const DEFAULT_AGENT_MODES: Readonly<Record<string, Mode>> = {
  molly: "ask",
  build: "ask",
  scout: "on",
  researcher: "on",
  implementer: "on",
  verifier: "on",
  "code-reviewer": "on",
  advisor: "on",
  general: "on",
  explore: "on",
}

export const DEFAULT_CACHES = [
  // bun
  "~/.bun",
  // go
  "~/go",
  "~/Library/Caches/go-build",
  // gradle
  "~/.gradle",
  // dart / flutter pub
  "~/.pub-cache",
  // xcode
  "~/Library/Developer/Xcode/DerivedData",
]

/** Directories inside the writable caches that hold executables on `PATH` or tool configuration. */
export const DEFAULT_DENY_WRITE = [
  "~/.bun/bin",
  "~/go/bin",
  "~/.pub-cache/bin",
  "~/.gradle/init.d",
  "~/.gradle/gradle.properties",
]

export const DEFAULT_DENY_READ = [
  "~/.ssh",
  "~/.aws",
  "~/.gnupg",
  "~/.netrc",
  "~/.kube",
  "~/.docker/config.json",
  "~/.config/gh",
  "~/.config/gcloud",
  "~/.config/kitten/token",
  "~/.config/opencode/secrets",
  // The harness's own state: provider credentials (database, auth.json), the service password (service.json) and the
  // process daemon's socket and token. Reading them from a command would hand over the harness.
  // Specific files, not the data directory: worktrees and shell output files live under it by default.
  "~/.local/share/opencode/opencode.db",
  "~/.local/share/opencode/opencode.db-wal",
  "~/.local/share/opencode/opencode.db-shm",
  "~/.local/share/opencode/auth.json",
  "~/.local/state/opencode",
  "~/.config/opencode/opencode.json",
  "~/.config/opencode/opencode.jsonc",
  "~/.molly/sandbox",
  "~/.npmrc",
  "~/.git-credentials",
  "~/.config/git/credentials",
  "~/.pypirc",
  "~/.cargo/credentials",
  "~/.cargo/credentials.toml",
  "~/.vault-token",
  "~/.azure",
  "~/.terraform.d",
  "~/.claude.json",
  "~/.claude/.credentials.json",
  "~/.claude/history.jsonl",
  "~/.claude/projects",
  // Shell history often holds pasted tokens.
  "~/.zsh_history",
  "~/.bash_history",
  "~/.local/share/opencode/storage",
  "~/.local/share/opencode/log",
  // molly's own server directories (`OPENCODE_DIR_NAME=molly`): the same files, under their own name. The service
  // registration holds the server password, so the config directory's `service.json` is on the list too.
  "~/.local/share/molly/opencode.db",
  "~/.local/share/molly/opencode.db-wal",
  "~/.local/share/molly/opencode.db-shm",
  "~/.local/share/molly/auth.json",
  "~/.local/share/molly/storage",
  "~/.local/share/molly/log",
  "~/.local/state/molly",
  "~/.config/molly/secrets",
  "~/.config/molly/service.json",
  "~/.config/molly/opencode.json",
  "~/.config/molly/opencode.jsonc",
  "~/.config/opencode/service.json",
  "~/Library/Keychains",
  "/Library/Keychains",
  // Browser profiles: cookies, saved logins and session tokens.
  "~/Library/Application Support/Google/Chrome",
  "~/Library/Application Support/Chromium",
  "~/Library/Application Support/BraveSoftware",
  "~/Library/Application Support/Microsoft Edge",
  "~/Library/Application Support/Arc",
  "~/Library/Application Support/Firefox",
  "~/Library/Safari",
  "~/Library/Cookies",
]

export const DEFAULT_DENY_SOCKETS = [
  "/var/run/docker.sock",
  "~/.docker/run/docker.sock",
  "~/.colima/default/docker.sock",
  "~/.orbstack/run/docker.sock",
  "~/.rd/docker.sock",
  "~/.lima/default/sock/docker.sock",
  // 1Password's ssh-agent and secret socket.
  "~/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock",
  // Secretive's ssh agent.
  "~/Library/Containers/com.maxgoedjen.Secretive.SecretAgent/Data",
]

export const DEFAULT_SCRUB_ENV = [
  "OPENCODE_SERVER_PASSWORD",
  "OPENCODE_SERVER_USERNAME",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "KITTEN_TOKEN",
  "*_API_KEY",
  "*_TOKEN",
  "*_SECRET",
  "*_SECRET_KEY",
  "*_PASSWORD",
  "*_PASSWD",
  "*_PASSPHRASE",
  "*_CREDENTIALS",
  "*_PRIVATE_KEY",
  "*_AUTH",
  "*_PAT",
  "*_KEY",
  "*_APIKEY",
  "*_AUTHTOKEN",
  "DOCKER_AUTH_CONFIG",
  "PGPASSWORD",
  "MYSQL_PWD",
  "DATABASE_URL",
]

export function defaults(): Config {
  return {
    mode: "ask",
    modeExplicit: false,
    network: true,
    runWithoutBackend: false,
    allowKeychain: false,
    remoteMachines: [],
    caches: [...DEFAULT_CACHES],
    writable: [],
    denyRead: [...DEFAULT_DENY_READ],
    denyWrite: [...DEFAULT_DENY_WRITE],
    denySockets: [...DEFAULT_DENY_SOCKETS],
    scrubEnv: [...DEFAULT_SCRUB_ENV],
    agents: {},
    classifier: { enabled: true, prodHosts: [], prodEffect: "ask", timeoutMs: 4000 },
    defaultPermissionMode: DEFAULT_PERMISSION_MODE,
    auto: { maxDenials: 3, timeoutMs: 15000 },
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const strings = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.every((item) => typeof item === "string") ? (value as string[]) : undefined

const mode = (value: unknown): Mode | undefined =>
  typeof value === "string" && (MODES as readonly string[]).includes(value) ? (value as Mode) : undefined

/**
 * Merges a user-supplied document over the defaults. Unknown or malformed fields are ignored, never trusted:
 * the one exception is an invalid `mode`, which falls back to `on`, because a typo must not switch the sandbox off.
 */
export function merge(input: unknown): Config {
  const config = defaults()
  if (!isRecord(input)) return config
  if ("mode" in input) {
    config.mode = mode(input.mode) ?? "on"
    config.modeExplicit = true
  }
  if (typeof input.network === "boolean") config.network = input.network
  // Consent is only the literal `true`: a string, a number or anything else is not a yes.
  config.runWithoutBackend = input.runWithoutBackend === true
  if (typeof input.allowKeychain === "boolean") config.allowKeychain = input.allowKeychain
  config.remoteMachines = (strings(input.remoteMachines) ?? []).filter((name) => name !== "local")
  config.caches = strings(input.caches) ?? config.caches
  config.writable = strings(input.writable) ?? config.writable
  config.denyRead = [...config.denyRead, ...(strings(input.denyRead) ?? [])]
  config.denyWrite = [...config.denyWrite, ...(strings(input.denyWrite) ?? [])]
  config.denySockets = [...config.denySockets, ...(strings(input.denySockets) ?? [])]
  config.scrubEnv = strings(input.scrubEnv) ?? config.scrubEnv
  if (isRecord(input.agents)) {
    for (const [name, value] of Object.entries(input.agents)) {
      if (!isRecord(value)) continue
      const agent: AgentConfig = {}
      if ("mode" in value) agent.mode = mode(value.mode) ?? "on"
      if (typeof value.network === "boolean") agent.network = value.network
      const writable = strings(value.writable)
      if (writable) agent.writable = writable
      const denyRead = strings(value.denyRead)
      if (denyRead) agent.denyRead = denyRead
      config.agents[name] = agent
    }
  }
  if (isRecord(input.classifier)) {
    const c = input.classifier
    if (typeof c.enabled === "boolean") config.classifier.enabled = c.enabled
    config.classifier.prodHosts = strings(c.prodHosts) ?? config.classifier.prodHosts
    if (c.prodEffect === "ask" || c.prodEffect === "deny") config.classifier.prodEffect = c.prodEffect
    if (typeof c.model === "string" && c.model.includes("/")) config.classifier.model = c.model
    if (typeof c.timeoutMs === "number" && c.timeoutMs > 0) config.classifier.timeoutMs = c.timeoutMs
  }
  if (isRecord(input.permissions)) {
    const p = input.permissions
    // An unknown default is the safe one, never a looser one.
    if ("defaultMode" in p) config.defaultPermissionMode = isPermissionMode(p.defaultMode) ? p.defaultMode : DEFAULT_PERMISSION_MODE
    if (isRecord(p.auto)) {
      const a = p.auto
      if (typeof a.maxDenials === "number" && Number.isInteger(a.maxDenials) && a.maxDenials >= 1 && a.maxDenials <= 20) config.auto.maxDenials = a.maxDenials
      if (typeof a.timeoutMs === "number" && a.timeoutMs >= 1000 && a.timeoutMs <= 120000) config.auto.timeoutMs = a.timeoutMs
      if (typeof a.model === "string" && a.model.includes("/")) config.auto.model = a.model
    }
  }
  return config
}

/** Whether this platform can wrap a command at all. Only macOS can (`sandbox-exec`). */
export const hasBackend = (platform: NodeJS.Platform): boolean => platform === "darwin"

/** Removes from `env`, in place, the variables a command must not inherit (`scrubEnv`). */
export function scrub(env: Record<string, string | undefined>, patterns: readonly string[]): void {
  for (const name of Object.keys(env)) if (patterns.some((pattern) => globMatch(pattern, name))) delete env[name]
}

export function configFile(env: Record<string, string | undefined> = process.env, home?: string): string {
  return path.join(mollyHome(env, home), "sandbox", "config.json")
}

/**
 * Reads `$MOLLY_HOME/sandbox/config.json`. Only this user-level file counts: project config is writable by the agent,
 * so it can't be allowed to weaken the sandbox. A missing file means defaults; an unreadable or unparsable one fails
 * closed to `mode: "on"` with every other default, so a corrupt file never leaves a command unsandboxed.
 */
export function load(env: Record<string, string | undefined> = process.env, home?: string): Config {
  const file = configFile(env, home)
  let text: string
  try {
    text = readFileSync(file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return defaults()
    return { ...defaults(), mode: "on" }
  }
  try {
    return merge(JSON.parse(text))
  } catch {
    return { ...defaults(), mode: "on" }
  }
}

export interface Resolved {
  mode: Mode
  network: boolean
  writable: string[]
  denyRead: string[]
  denyWrite: string[]
}

/** The effective settings for one agent, with `~` expanded. `agent` undefined means "not matched to an agent". */
export function resolve(config: Config, agent: string | undefined, home: string): Resolved {
  const override = agent === undefined ? undefined : config.agents[agent]
  const expand = (list: string[]) => list.map((item) => expandHome(item, home))
  const builtin = agent === undefined || config.modeExplicit ? undefined : DEFAULT_AGENT_MODES[agent]
  return {
    mode: override?.mode ?? builtin ?? config.mode,
    network: override?.network ?? config.network,
    writable: expand([...config.caches, ...config.writable, ...(override?.writable ?? [])]),
    denyRead: expand([...config.denyRead, ...(override?.denyRead ?? [])]),
    denyWrite: expand(config.denyWrite),
  }
}

/**
 * The settings for every scope at once: the top level and each agent that has an override or a built-in default. For work done on
 * a session's behalf that no agent's command owns (a formatter), where taking one agent's settings could be the widest of them.
 */
export function resolveEvery(config: Config, home: string): Resolved[] {
  const agents = new Set([...Object.keys(config.agents), ...(config.modeExplicit ? [] : Object.keys(DEFAULT_AGENT_MODES))])
  return [resolve(config, undefined, home), ...[...agents].map((agent) => resolve(config, agent, home))]
}

const RANK: Record<Mode, number> = { off: 0, ask: 1, on: 2 }

/** The stricter of several resolved settings, used when a command can't be attributed to a single agent. */
export function strictest(items: Resolved[]): Resolved {
  const first = items[0]
  return items.slice(1).reduce<Resolved>(
    (acc, item) => ({
      mode: RANK[item.mode] > RANK[acc.mode] ? item.mode : acc.mode,
      network: acc.network && item.network,
      writable: acc.writable.filter((entry) => item.writable.includes(entry)),
      denyRead: [...new Set([...acc.denyRead, ...item.denyRead])],
      denyWrite: [...new Set([...acc.denyWrite, ...item.denyWrite])],
    }),
    first,
  )
}

export function globMatch(pattern: string, value: string): boolean {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")
  return new RegExp(`^${escaped}$`, "i").test(value)
}
