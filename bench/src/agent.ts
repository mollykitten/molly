import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RunConfig, Tokens } from "./types"
import { expandHome } from "./util"

export const DEFAULT_PROVIDER_CONFIG = "~/.config/opencode/opencode.json"
export const DEFAULT_PLUGIN = "~/.config/opencode/plugins/molly-prompt"

export type Isolation = {
  root: string
  configDir: string
  env: Record<string, string>
  /**
   * Provider secrets, by environment variable name. They are NOT in any file: the isolated config refers to them
   * as `{env:NAME}`, and the runner puts them into the agent's process environment only.
   */
  secrets: Record<string, string>
}

const SECRET_KEY = /(^|[-_.])(api[-_]?key|key|token|secret|password)$/i
const REFERENCE = /^\s*\{(env|file):/

/** Replaces literal secrets in a provider block by `{env:NAME}` placeholders and returns the values separately. */
export function extractSecrets(provider: unknown): { provider: unknown; secrets: Record<string, string> } {
  const secrets: Record<string, string> = {}
  const visit = (value: unknown, path: string, key: string): unknown => {
    if (typeof value === "string" && value.length > 0 && SECRET_KEY.test(key) && !REFERENCE.test(value)) {
      const name = `MOLLY_BENCH_SECRET_${path.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()}`
      secrets[name] = value
      return `{env:${name}}`
    }
    if (Array.isArray(value)) return value.map((v, i) => visit(v, `${path}_${i}`, key))
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, visit(v, `${path}_${k}`, k)]))
    }
    return value
  }
  return { provider: visit(provider, "provider", "provider"), secrets }
}

/** Removes known secret values from text that is about to be stored. */
export function redact(text: string, secrets: Record<string, string>): string {
  let out = text
  for (const value of Object.values(secrets)) if (value.length >= 8) out = out.split(value).join("[redacted]")
  return out
}

/** Where the agent's profile plugin writes one JSON line per request (`MOLLY_PROFILE_LOG`). */
export const profileLogPath = (root: string) => join(root, "profile.log")

/**
 * Which profile a run's requests used, from the profile log: the most frequent profile id; `null` when every line says
 * none applied; `undefined` when there is no log or no line, which means the build has no profiles to log.
 */
export function readProfileLog(text: string | undefined): string | null | undefined {
  if (!text) return undefined
  const counts = new Map<string | null, number>()
  for (const line of text.split("\n")) {
    if (!line.trim()) continue
    try {
      const profile = (JSON.parse(line) as { profile?: unknown }).profile
      const key = typeof profile === "string" ? profile : null
      counts.set(key, (counts.get(key) ?? 0) + 1)
    } catch {
      continue
    }
  }
  if (counts.size === 0) return undefined
  const named = [...counts].filter(([key]) => key !== null).sort((a, b) => b[1] - a[1])
  return named.length > 0 ? named[0]![0] : null
}

const PROMPT_FILES = ["base.md", "tools.md", "compaction.md"]
const CONFIG_DIR_EXPR = 'join(homedir(), ".config/opencode")'

/**
 * The molly-prompt plugin looks for its instruction files in a hardcoded `~/.config/opencode`. For the bench
 * it is pointed at the isolated config directory instead, so the prompt set under test is the one that loads
 * and the user's own files are never read. Returns undefined when the plugin has an unknown shape.
 */
export function patchPluginSource(source: string): string | undefined {
  if (!source.includes(CONFIG_DIR_EXPR)) return undefined
  return source.replace(CONFIG_DIR_EXPR, `(process.env.OPENCODE_CONFIG_DIR ?? ${CONFIG_DIR_EXPR})`)
}

/**
 * Builds a throwaway opencode config and data tree under `root`. Only the provider block of the user's config
 * is copied (it carries the model endpoint and key); instructions, plugins, agents and permissions of the
 * user's setup are deliberately left out so every run starts from the same blank state.
 */
export function buildIsolation(
  root: string,
  config: RunConfig,
  providerConfig = DEFAULT_PROVIDER_CONFIG,
  pluginDir = DEFAULT_PLUGIN,
  /** Paths the agent must not touch: the original repository the snapshot came from. */
  denyPaths: string[] = [],
): Isolation {
  const configDir = join(root, "config", "opencode")
  for (const d of [configDir, join(root, "data"), join(root, "state"), join(root, "cache")]) mkdirSync(d, { recursive: true })

  const source = JSON.parse(readFileSync(expandHome(providerConfig), "utf8")) as Record<string, unknown>
  const deny = (action: string, resource: string) => ({ action, resource, effect: "deny" })
  const { provider, secrets } = extractSecrets(source.provider ?? {})
  const slim = {
    $schema: source.$schema,
    provider,
    // --auto approves whatever is not explicitly denied. Nothing outside the snapshot is needed to solve a task,
    // and the original repository holds the real fix in its history. This is a guard rail, not a sandbox.
    permissions: [
      deny("external_directory", "*"),
      ...denyPaths.flatMap((p) => {
        const bare = p.replace(/\/+$/, "")
        return [deny("read", `${bare}*`), deny("edit", `${bare}*`), deny("shell", `*${bare}*`)]
      }),
    ],
  }
  writeFileSync(join(configDir, "opencode.json"), JSON.stringify(slim, null, 2), { mode: 0o600 })

  if (config.promptSet) {
    const set = expandHome(config.promptSet)
    if (!existsSync(join(set, "base.md"))) throw new Error(`prompt set ${set} has no base.md`)
    const dest = join(configDir, "instructions", "molly")
    mkdirSync(dest, { recursive: true })
    for (const f of PROMPT_FILES) if (existsSync(join(set, f))) cpSync(join(set, f), join(dest, f))
    const plugin = expandHome(pluginDir)
    const entry = join(plugin, "index.ts")
    if (!existsSync(entry)) throw new Error(`molly-prompt plugin not found at ${plugin}`)
    const patched = patchPluginSource(readFileSync(entry, "utf8"))
    if (!patched) throw new Error(`molly-prompt plugin at ${plugin} no longer has the expected config-dir line; update patchPluginSource`)
    const out = join(configDir, "plugins", "molly-prompt")
    mkdirSync(out, { recursive: true })
    for (const name of ["index.ts", "package.json"]) {
      if (name !== "index.ts" && !existsSync(join(plugin, name))) continue
      cpSync(join(plugin, name), join(out, name))
    }
    writeFileSync(join(out, "index.ts"), patched)
  }
  if (config.skills) {
    const skills = expandHome(config.skills)
    if (!existsSync(skills)) throw new Error(`skills directory ${skills} not found`)
    cpSync(skills, join(configDir, "skills"), { recursive: true })
  }

  // opencode resolves ~/.claude (CLAUDE.md, skills) and ~/.agents through Global.home, which this overrides
  // without moving HOME itself: Go, Dart and Flutter caches stay where the checks expect them.
  const fakeHome = join(root, "home")
  mkdirSync(fakeHome, { recursive: true })
  const env: Record<string, string> = {
    OPENCODE_TEST_HOME: fakeHome,
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_STATE_HOME: join(root, "state"),
    XDG_CACHE_HOME: join(root, "cache"),
    OPENCODE_CONFIG_DIR: configDir,
    OPENCODE_DISABLE_AUTOUPDATE: "1",
  }
  if (!config.promptSet && !config.builtinPrompt) env.MOLLY_PROMPT = "0"
  // molly's own data and settings (profiles, judge, memory) come from here, never from the user's real ~/.molly: a
  // personal override there would otherwise change one arm of an A/B and nothing in the results would say so.
  const mollyHome = join(root, "molly-home")
  mkdirSync(mollyHome, { recursive: true })
  env.MOLLY_HOME = mollyHome
  env.MOLLY_PROFILE_LOG = profileLogPath(root)
  if (config.profiles === "off") env.MOLLY_PROFILES = "0"
  return { root, configDir, env, secrets }
}

export function agentCommand(config: RunConfig, prompt: string): string {
  const args = [config.bin, "run", "--standalone", "--auto", "--archived", "--format", "json", "-m", config.model]
  if (config.agent) args.push("--agent", config.agent)
  args.push(prompt)
  return args.map((a) => `'${a.replaceAll("'", "'\\''")}'`).join(" ")
}

export type AgentStats = {
  tokens: Tokens
  cost: number
  toolCalls: number
  finalText: string
  errors: string[]
}

export const emptyTokens = (): Tokens => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 })

export function addTokens(a: Tokens, b: Tokens): Tokens {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    reasoning: a.reasoning + b.reasoning,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
  }
}

/**
 * Reads the `--format json` event stream of `opencode run`. Tool calls made through the codemode `execute`
 * tool count once per inner call, so a model that batches work does not look cheaper than one that does not.
 */
export function parseEvents(jsonl: string): AgentStats {
  const stats: AgentStats = { tokens: emptyTokens(), cost: 0, toolCalls: 0, finalText: "", errors: [] }
  const texts: { messageID: string; text: string }[] = []
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue
    let event: any
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    const part = event.part
    switch (event.type) {
      case "step_finish": {
        const t = part?.tokens ?? {}
        stats.tokens = addTokens(stats.tokens, {
          input: Number(t.input) || 0,
          output: Number(t.output) || 0,
          reasoning: Number(t.reasoning) || 0,
          cacheRead: Number(t.cache?.read) || 0,
          cacheWrite: Number(t.cache?.write) || 0,
        })
        stats.cost += Number(part?.cost) || 0
        break
      }
      case "tool_use": {
        const inner = part?.state?.metadata?.metadata?.toolCalls
        stats.toolCalls += part?.tool === "execute" && Array.isArray(inner) ? Math.max(1, inner.length) : 1
        break
      }
      case "text":
        if (typeof part?.text === "string") texts.push({ messageID: String(part.messageID ?? ""), text: part.text })
        break
      case "error":
        stats.errors.push(String(event.error?.message ?? event.error?.type ?? "error"))
        break
    }
  }
  const last = texts.at(-1)
  if (last) stats.finalText = texts.filter((t) => t.messageID === last.messageID).map((t) => t.text).join("\n")
  return stats
}
