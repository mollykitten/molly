export * as ExtensionsStore from "./extensions-store.js"

import { createHash } from "node:crypto"
import { readFileSync, realpathSync } from "node:fs"
import path from "node:path"
import { writeFileAtomic } from "@opencode/plugin-molly-sandbox/user-config"
import type { Document, Entry } from "@opencode/schema/config"
import { Mcp } from "@opencode/schema/mcp"
import type { MollyExtensions } from "@opencode/schema/molly-extensions"
import { Option, Schema } from "effect"
import { MollyHome } from "./home.js"
import { JudgeTrust } from "./judge-trust.js"

/**
 * The files behind Settings > Extensions, all under `$MOLLY_HOME` and all written only by the settings RPC:
 * - `mcp/servers.json`: the servers the user added in Settings (`servers`) and the names of servers they switched off (`off`).
 * - `mcp/trust.json`: the approvals of a project's servers, `{ "<project>": "<hash of the definitions>" }`, the judge's format.
 * - `extensions/disabled.json`: the plugins and skills the user switched off.
 * Reads never throw: a missing or damaged file is an empty one, and a damaged servers file simply adds nothing.
 */

export const SERVERS_FILE = "servers.json"
export const DISABLED_FILE = "disabled.json"

export const serversFile = () => path.join(MollyHome.mcp(), SERVERS_FILE)
export const trustFile = () => path.join(MollyHome.mcp(), JudgeTrust.FILE)
export const disabledFile = () => path.join(MollyHome.extensions(), DISABLED_FILE)

const read = (file: string) => {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return undefined
  }
}

// --- the user's servers -------------------------------------------------------------------------------------------

const ServersFile = Schema.Struct({
  servers: Schema.optionalKey(Schema.Record(Schema.String, Mcp.ServerConfig)),
  off: Schema.optionalKey(Schema.Array(Schema.String)),
})
const decodeServers = Schema.decodeUnknownOption(Schema.fromJsonString(ServersFile))

export type McpStore = {
  readonly servers: Readonly<Record<string, Mcp.ServerConfig>>
  readonly off: readonly string[]
}

export function readMcp(): McpStore {
  const text = read(serversFile())
  const parsed = text === undefined ? undefined : Option.getOrUndefined(decodeServers(text))
  return { servers: parsed?.servers ?? {}, off: parsed?.off ?? [] }
}

export function writeMcp(store: McpStore): void {
  const servers = Object.fromEntries(Object.entries(store.servers).map(([name, config]) => [name, plain(config)]))
  writeFileAtomic(serversFile(), JSON.stringify({ servers, off: [...store.off].sort() }, null, 2) + "\n")
}

/** A config as the plain object it was written as, so `JSON.stringify` of a Schema class stays a plain file. */
const plain = (config: Mcp.ServerConfig) => JSON.parse(JSON.stringify(config)) as unknown

// --- approvals ---------------------------------------------------------------------------------------------------

export const readTrust = () => JudgeTrust.parse(read(trustFile()))

export function writeTrust(projects: JudgeTrust.Projects): void {
  writeFileAtomic(trustFile(), JudgeTrust.render(projects))
}

// --- plugins and skills switched off ------------------------------------------------------------------------------

const DisabledFile = Schema.Struct({
  plugins: Schema.optionalKey(Schema.Array(Schema.String)),
  skills: Schema.optionalKey(Schema.Array(Schema.String)),
})
const decodeDisabled = Schema.decodeUnknownOption(Schema.fromJsonString(DisabledFile))

export type Disabled = { readonly plugins: readonly string[]; readonly skills: readonly string[] }

export function readDisabled(): Disabled {
  const text = read(disabledFile())
  const parsed = text === undefined ? undefined : Option.getOrUndefined(decodeDisabled(text))
  return { plugins: parsed?.plugins ?? [], skills: parsed?.skills ?? [] }
}

export function writeDisabled(disabled: Disabled): void {
  writeFileAtomic(
    disabledFile(),
    JSON.stringify({ plugins: [...disabled.plugins].sort(), skills: [...disabled.skills].sort() }, null, 2) + "\n",
  )
}

// --- which config documents are the project's ---------------------------------------------------------------------

const COMPAT_DIRECTORIES = new Set([".opencode", ".claude", ".agents"])

/**
 * Whether a config document belongs to the project: it sits in a directory on the way from the project's directory up
 * (the directory itself, or its `.opencode`, `.claude` or `.agents`), and that directory is not the user's global config
 * directory. Config discovery finds project files by walking up like this, so everything it finds that is not global is
 * the repository's. A document without a path (config given in the environment) is the user's own.
 */
export function isProjectDocument(file: string | undefined, locationDirectory: string, globalConfig: string): boolean {
  if (file === undefined) return false
  const parent = path.dirname(file)
  const directory = COMPAT_DIRECTORIES.has(path.basename(parent)) ? path.dirname(parent) : parent
  if (path.resolve(parent) === path.resolve(globalConfig) || path.resolve(directory) === path.resolve(globalConfig)) return false
  const relative = path.relative(directory, locationDirectory)
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

export type Defined = { readonly config: Mcp.ServerConfig; readonly file: string | undefined }

const documents = (entries: readonly Entry[]) =>
  entries.filter((entry): entry is Document => entry.type === "document")

/** The servers the documents define, later documents replacing earlier ones, the way the MCP config plugin merges them. */
export function definedBy(entries: readonly Entry[], include: (document: Document) => boolean): Map<string, Defined> {
  const servers = new Map<string, Defined>()
  for (const document of documents(entries)) {
    if (!include(document)) continue
    for (const [name, config] of Object.entries(document.info.mcp?.servers ?? {})) servers.set(name, { config, file: document.path })
  }
  return servers
}

/** The global timeout defaults the documents set, merged in config order (each server can override them). */
export function timeoutDefaults(entries: readonly Entry[]) {
  return Object.assign({}, ...documents(entries).flatMap((entry) => (entry.info.mcp?.timeout ? [entry.info.mcp.timeout] : [])))
}

// --- the approval hash --------------------------------------------------------------------------------------------

const sha = (text: string) => createHash("sha256").update(text).digest("hex")

/** JSON with every object's keys in order, so the same definitions always give the same text. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value && typeof value === "object")
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`
  return JSON.stringify(value) ?? "null"
}

/** What an approval is pinned to: the names and the full definitions. Any change to either asks again. */
export function approvalHash(servers: ReadonlyMap<string, Defined>): string {
  return sha(canonical([...servers].map(([name, defined]) => [name, JSON.parse(JSON.stringify(defined.config))])))
}

// --- what the page shows ------------------------------------------------------------------------------------------

/** A URL for the page: no user name, no password, no query or fragment (a token often rides in one). */
export function redactUrl(value: string): string {
  try {
    const url = new URL(value)
    url.username = ""
    url.password = ""
    url.search = ""
    url.hash = ""
    return url.toString()
  } catch {
    return value.replace(/[?#].*$/, "")
  }
}

/** The command line, or the redacted URL, as the page prints it. */
export function target(config: Mcp.ServerConfig): string {
  return config.type === "local" ? config.command.join(" ") : redactUrl(config.url)
}

export const NAME = /^[A-Za-z0-9_-]{1,64}$/

/** A server the user typed in, as the core's config (or why it is not usable). */
export function fromInput(input: MollyExtensions.McpInput): { readonly config: Mcp.ServerConfig } | { readonly problem: string } {
  if (input.type === "stdio") {
    const command = input.command.trim()
    if (command === "") return { problem: "A command is needed." }
    if ([command, ...input.args].some((word) => /[\u0000\r\n]/.test(word))) return { problem: "The command cannot contain a line break." }
    const environment = cleanPairs(input.env, "environment variable")
    if ("problem" in environment) return environment
    return {
      config: new Mcp.LocalConfig({
        type: "local",
        command: [command, ...input.args.filter((word) => word !== "")],
        ...(Object.keys(environment.pairs).length ? { environment: environment.pairs } : {}),
      }),
    }
  }

  let url: URL
  try {
    url = new URL(input.url.trim())
  } catch {
    return { problem: "The address is not a valid URL." }
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { problem: "The address must start with http:// or https://." }
  const headers = cleanPairs(input.headers, "header")
  if ("problem" in headers) return headers
  return {
    config: new Mcp.RemoteConfig({
      type: "remote",
      url: url.toString(),
      ...(Object.keys(headers.pairs).length ? { headers: headers.pairs } : {}),
    }),
  }
}

function cleanPairs(pairs: Readonly<Record<string, string>>, what: string): { readonly pairs: Record<string, string> } | { readonly problem: string } {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(pairs)) {
    const name = key.trim()
    if (name === "") continue
    if (!/^[A-Za-z0-9_.-]+$/.test(name)) return { problem: `"${name}" is not a valid ${what} name.` }
    if (/[\u0000\r\n]/.test(value)) return { problem: `The value of ${name} cannot contain a line break.` }
    out[name] = value
  }
  return { pairs: out }
}

// --- the project gate ---------------------------------------------------------------------------------------------

export type GateContext = {
  /** The project's directory, where config discovery starts. */
  readonly directory: string
  /** The user's global config directory, whose files are never the project's. */
  readonly globalConfig: string
  /** The project as its approval is stored: the canonical directory of the checkout. */
  readonly canonical: string
}

/** The key a project's approval is stored under: the real directory, so a symlink does not give two identities. */
export function approvalKey(canonical: string): string {
  try {
    return realpathSync(canonical)
  } catch {
    return canonical
  }
}

export type Gate = {
  readonly state: "none" | JudgeTrust.State
  /** What the project's own config documents define. */
  readonly project: Map<string, Defined>
  readonly hash: string | undefined
}

/** Whether the project's MCP servers are approved, judged on one snapshot of the config entries. */
export function projectGate(entries: readonly Entry[], context: GateContext): Gate {
  const project = definedBy(entries, (document) => isProjectDocument(document.path, context.directory, context.globalConfig))
  if (project.size === 0) return { state: "none", project, hash: undefined }
  const hash = approvalHash(project)

  return { state: JudgeTrust.state(readTrust(), approvalKey(context.canonical), hash), project, hash }
}

/**
 * The config documents the MCP set may be built from. The project's own documents are left out until the user approved
 * exactly what they define, so a server a repository names never reaches the set (and never starts). The MCP config plugin
 * calls this on the entries it holds, so the decision and the servers come from one snapshot: nothing can be approved on
 * one reading of the files and started on another.
 */
export function gatedDocuments(entries: readonly Entry[], context: GateContext): Document[] {
  const gate = projectGate(entries, context)

  return documents(entries).filter(
    (document) =>
      gate.state === "none" ||
      gate.state === "trusted" ||
      !isProjectDocument(document.path, context.directory, context.globalConfig),
  )
}

// --- the page's writes are the user's ----------------------------------------------------------------------------

/**
 * A shell request (or the `opencode://` fetch of a Code Mode script, asked as one) as plain text to look in: with `%xx`
 * escapes undone, and with quotes, backslashes and line continuations taken out, so a name split across quotes
 * (`'molly.ext''ensions'`) is read as the name. Lower case.
 */
function spellings(resource: string): string[] {
  const texts = [resource]
  try {
    texts.push(decodeURIComponent(resource))
  } catch {}

  return texts.map((text) => text.replace(/\\\r?\n/g, "").replace(/["'`\\]/g, "").toLowerCase())
}

/**
 * Whether a request would call this page's RPC: its path, or `opencode api rpc.call` with its id. Adding an MCP server
 * through it starts any command at once and keeps it across restarts, and approving a project's servers is what lets a
 * repository run its own, so the way to it through the API is closed to every agent.
 *
 * This is the first line only: it reads the text of the command, so a name put together by the shell (a variable, a
 * `$(…)`, an encoded string) gets past it. The structural fix is an agent that cannot reach the server's API at all.
 */
export function reachesRpc(resource: string): boolean {
  return spellings(resource).some(
    (plain) =>
      /\/api\/rpc\/molly\.extensions(?:[/\s?#]|$)/.test(plain) ||
      (/\bopencode\b/.test(plain) && /\brpc\.call\b/.test(plain) && /molly\.extensions/.test(plain)),
  )
}

/**
 * Whether a request would change the MCP servers of the running server through the API (`PUT` or `DELETE
 * /api/experimental/mcp/<name>`, `…/connect`, `…/disconnect`, or `opencode api mcp.add|remove|connect|disconnect`). Adding
 * one starts any command without anyone approving it. The same first line as `reachesRpc`, with the same limit.
 */
export function reachesMcpApi(resource: string): boolean {
  return spellings(resource).some(
    (plain) =>
      /\/api\/experimental\/mcp(?:[/\s?#]|$)/.test(plain) ||
      (/\bopencode\b/.test(plain) && /\b(?:experimental\.)?mcp\.(?:add|remove|connect|disconnect)\b/.test(plain)),
  )
}
