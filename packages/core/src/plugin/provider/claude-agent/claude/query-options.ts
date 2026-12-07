export * as ClaudeQueryOptions from "./query-options.js"

import type { LanguageModelV3FunctionTool } from "@ai-sdk/provider"
import type { Options } from "@anthropic-ai/claude-agent-sdk"
import os from "node:os"
import path from "node:path"
import { ToolHooks } from "../tools/hooks.js"
import type { PendingTools } from "../tools/pending.js"
import { ToolNames } from "../tools/names.js"
import { ToolServer } from "../tools/server.js"
import type { ClaudeIO } from "./io.js"

// Claude Code features that duplicate opencode's. opencode's version wins (specs/v2/claude-agent-provider.md, "Turned Off").
const ISOLATION_ENV = {
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  DISABLE_AUTO_COMPACT: "1",
  CLAUDE_CODE_ENABLE_AWAY_SUMMARY: "0",
  ENABLE_TOOL_SEARCH: "false",
  CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1",
  CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: "1",
  CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1",
  // Raised so opencode's own truncation applies instead
  MAX_MCP_OUTPUT_TOKENS: "200000",
  // OpenCode changes the system prompt and tools mid-session (agent switches, instruction edits). Without this,
  // Claude Code replays thinking bound to the old prompt and the API rejects the request.
  CLAUDE_CODE_POLISHED_DEWDROP: "drop",
  // molly: no custom entrypoint label. Upstream sets "opencode" so usage is counted differently from the SDK's default
  // `sdk-ts`; molly leaves the label to the SDK, so the traffic is reported as what it is. Unset here so an inherited
  // value from the shell cannot relabel it either.
  CLAUDE_CODE_ENTRYPOINT: undefined,
  // Skips OAuth, so the subscription would not be used
  CLAUDE_CODE_SIMPLE: undefined,
  // A shell-level effort override would take precedence over OpenCode's live effort settings.
  CLAUDE_CODE_EFFORT_LEVEL: undefined,
  // Caps every OpenCode tool call, which would fail subagents and permission prompts that run longer
  MCP_TOOL_TIMEOUT: undefined,
}

// molly: variables that belong to another Claude Code or Claude Desktop session, because molly was started from inside one.
// Passed on, they make the Claude Agent subprocess act as that session (its id, its messaging token, its entrypoint, its
// model routing, an SDK parent) or, with `CLAUDE_CODE_OAUTH_TOKEN`, run on someone else's login. Everything molly means a
// subprocess to have is set after this filter (`ISOLATION_ENV`, `connectionEnv`). docs/molly/claude-agent.md lists the why.
const SESSION_PREFIXES = ["CLAUDE_CODE_", "CLAUDE_AGENT_SDK_", "CLAUDE_PREVIEW_"] as const
const SESSION_NAMES = ["CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT"] as const

/**
 * What decides where Claude's traffic goes and who is billed. They come from the shell only when the user turned on "Use my
 * environment's Anthropic settings" (the provider option `useEnvironment`); otherwise they are left out, so a base URL, a
 * key or a gateway header set for another tool cannot take Claude Agent off the subscription or send the subscription's
 * requests elsewhere. That is: the key, token and base URL; `ANTHROPIC_CUSTOM_HEADERS` (a gateway's token travels in it) and
 * `ANTHROPIC_UNIX_SOCKET`; every other `ANTHROPIC_*BASE_URL` (Bedrock, Vertex, Foundry, AWS, Mantle); `ANTHROPIC_FOUNDRY_*`,
 * `ANTHROPIC_BEDROCK_*`, `ANTHROPIC_VERTEX_*` and `ANTHROPIC_AWS_*` (keys, resources, projects); `AWS_BEARER_TOKEN_BEDROCK`;
 * and the cloud switches `CLAUDE_CODE_USE_*`. docs/molly/claude-agent.md has the same list.
 */
export const ANTHROPIC_ENV = [
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_CUSTOM_HEADERS",
  "ANTHROPIC_UNIX_SOCKET",
  "AWS_BEARER_TOKEN_BEDROCK",
] as const
export const ANTHROPIC_ENV_PREFIXES = [
  "ANTHROPIC_FOUNDRY_",
  "ANTHROPIC_BEDROCK_",
  "ANTHROPIC_VERTEX_",
  "ANTHROPIC_AWS_",
] as const
const CLOUD_PREFIX = "CLAUDE_CODE_USE_"

/** The provider option, carried from `connectionEnv` to `base` inside the connection (it is removed there). */
export const USE_ENVIRONMENT = "MOLLY_USE_ENVIRONMENT"

const isCloudSwitch = (name: string) => name.startsWith(CLOUD_PREFIX)
/** Whether `name` decides where Claude's traffic goes or who is billed (see `ANTHROPIC_ENV`). */
export const isAnthropicSetting = (name: string) =>
  (ANTHROPIC_ENV as readonly string[]).includes(name) ||
  ANTHROPIC_ENV_PREFIXES.some((prefix) => name.startsWith(prefix)) ||
  (name.startsWith("ANTHROPIC_") && name.endsWith("BASE_URL")) ||
  isCloudSwitch(name)
const isSession = (name: string) =>
  (SESSION_NAMES as readonly string[]).includes(name) ||
  (SESSION_PREFIXES.some((prefix) => name.startsWith(prefix)) && !isCloudSwitch(name))

/** The names in `env` that `hostEnv` would keep out as Anthropic settings, for a warning. Empty values do not count. */
export function anthropicEnvNames(env: Readonly<Record<string, string | undefined>>): string[] {
  return Object.keys(env)
    .filter((name) => isAnthropicSetting(name) && !!env[name])
    .sort()
}

/**
 * The shell environment as the Claude Agent subprocess gets it: another session's variables dropped always, the Anthropic
 * settings (key, token, base URL, cloud switches) only with `useEnvironment`.
 */
export function hostEnv(
  env: Readonly<Record<string, string | undefined>>,
  options: { readonly useEnvironment?: boolean } = {},
): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {}
  for (const [name, value] of Object.entries(env)) {
    if (isSession(name)) continue
    if (!options.useEnvironment && isAnthropicSetting(name)) continue
    result[name] = value
  }
  return result
}

export function connectionEnv(connection: {
  readonly settings?: Readonly<Record<string, unknown>>
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: Readonly<Record<string, unknown>>
}): Record<string, string> {
  const env: Record<string, string> = {}
  const settings = connection.settings ?? {}
  if (settings.useEnvironment === true) env[USE_ENVIRONMENT] = "1"
  if (typeof settings.baseURL === "string") env.ANTHROPIC_BASE_URL = settings.baseURL
  if (typeof settings.apiKey === "string") env.ANTHROPIC_API_KEY = settings.apiKey
  if (typeof settings.authToken === "string") env.ANTHROPIC_AUTH_TOKEN = settings.authToken
  if (typeof settings.headerTimeout === "number") env.API_TIMEOUT_MS = String(settings.headerTimeout)
  if (typeof settings.chunkTimeout === "number") env.CLAUDE_STREAM_IDLE_TIMEOUT_MS = String(settings.chunkTimeout)
  // ClaudeAccounts picks the folder for each request. The login check and model list use the first.
  const dirs = configDirs(settings.configDir)
  if (dirs.length > 0) env.CLAUDE_CONFIG_DIR = dirs[0]
  const headers: string[] = []
  for (const [name, value] of Object.entries(connection.headers ?? {})) {
    headers.push(`${name}: ${value}`)
  }
  if (headers.length > 0) env.ANTHROPIC_CUSTOM_HEADERS = headers.join("\n")
  if (connection.body !== undefined && Object.keys(connection.body).length > 0) {
    env.CLAUDE_CODE_EXTRA_BODY = JSON.stringify(connection.body)
  }
  return env
}

export function configDirs(value: unknown) {
  const dirs: string[] = []
  for (const item of Array.isArray(value) ? value : [value]) {
    if (typeof item !== "string") continue
    // Claude Code does not expand ~, so a configDir like ~/.claude-work would point inside the project.
    // An absolute path also means Claude Code and our own transcript lookups agree on the folder.
    const dir = item.startsWith("~/") ? path.join(os.homedir(), item.slice(2)) : item
    dirs.push(path.resolve(dir))
  }
  return dirs
}

// molly: one Claude account, never a pool. Upstream can rotate a refused chat across several `configDir` folders
// (ClaudeAccounts), but moving between accounts to get around a usage limit is not ordinary individual use of a
// subscription. molly runs on the first folder only (or the default login when none is set) and shows a refused request
// as the limit error it is. `configDirs` above stays as upstream wrote it; every molly call site uses this instead.
export function accountDirs(value: unknown) {
  return configDirs(value).slice(0, 1)
}

/** The folders of a `configDir` list that molly does not use, for a warning and a note in Settings. */
export function ignoredDirs(value: unknown) {
  return configDirs(value).slice(1)
}

// Claude Code keeps its state in ~/.claude.json only while CLAUDE_CONFIG_DIR is unset. Naming the default folder moves
// that to ~/.claude/.claude.json, which can hold an older model list, so the default folder is used by not naming it.
export function withoutDefaultFolder(connection: Readonly<Record<string, string>>, io: ClaudeIO.Interface) {
  if (connection.CLAUDE_CONFIG_DIR !== path.join(os.homedir(), ".claude")) return connection
  // With the variable already set for opencode, leaving it out would run that folder instead.
  if (io.env().CLAUDE_CONFIG_DIR !== undefined) return connection
  const { CLAUDE_CONFIG_DIR: _, ...rest } = connection
  return rest
}

export function base(input: {
  executable: string
  io: ClaudeIO.Interface
  connection?: Readonly<Record<string, string>>
}): Options {
  const { [USE_ENVIRONMENT]: use, ...connection } = input.connection ?? {}
  return {
    pathToClaudeCodeExecutable: input.executable,
    spawnClaudeCodeProcess: input.io.spawn,
    env: { ...hostEnv(input.io.env(), { useEnvironment: use === "1" }), ...connection, ...ISOLATION_ENV },
    settingSources: [],
    settings: { disableAllHooks: true },
    // Without summaries, OpenCode has no reasoning text to display
    thinking: { type: "adaptive", display: "summarized" },
    strictMcpConfig: true,
    skills: [],
    tools: [],
    permissionMode: "dontAsk",
    allowedTools: [`${ToolNames.PREFIX}*`],
    verbatimPrompts: true,
  }
}

export async function session(input: {
  readonly executable: string
  readonly io: ClaudeIO.Interface
  readonly connection?: Readonly<Record<string, string>>
  readonly directory: string
  readonly model: string
  readonly effort?: Options["effort"]
  readonly maxOutputTokens?: number
  readonly system: NonNullable<Options["systemPrompt"]>
  readonly tools: readonly LanguageModelV3FunctionTool[]
  readonly pending: PendingTools.Interface
  // Side calls run without saving a transcript
  readonly persist: boolean
  readonly resume?: string
}): Promise<Options> {
  const options: Options = {
    ...base(input),
    cwd: input.directory,
    model: input.model,
    effort: input.effort,
    systemPrompt: input.system,
    includePartialMessages: true,
    persistSession: input.persist,
    hooks: ToolHooks.make(input.pending),
    mcpServers: {},
  }
  if (input.maxOutputTokens !== undefined) {
    options.env = { ...options.env, CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(input.maxOutputTokens) }
  }
  if (input.tools.length > 0)
    options.mcpServers = { [ToolNames.SERVER]: await ToolServer.make(input.tools, input.pending) }
  if (input.resume !== undefined) {
    options.resume = input.resume
    return options
  }
  options.sessionId = crypto.randomUUID()
  return options
}
