export * as ExtensionsStore from "./extensions-store.js"

import { createHash } from "node:crypto"
import { readFileSync, realpathSync, renameSync } from "node:fs"
import path from "node:path"
import { writeFileAtomic } from "@molly/plugin-sandbox/user-config"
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

const decodeServer = Schema.decodeUnknownOption(Mcp.ServerConfig)

export type StoreProblem = { readonly message: string; readonly damaged: boolean }

export type McpStore = {
  readonly servers: Readonly<Record<string, Mcp.ServerConfig>>
  readonly off: readonly string[]
  /** Entries of the file that are not a server this version reads. They are written back as they were, never dropped. */
  readonly kept: Readonly<Record<string, unknown>>
  readonly problems: readonly StoreProblem[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** The file as JSON, or why it is not: a missing file is an empty one, a file that does not parse is damaged. */
function readJson(file: string): { readonly value: Record<string, unknown> } | { readonly problem: string } {
  const text = read(file)
  if (text === undefined) return { value: {} }
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? { value: parsed } : { problem: `${path.basename(file)} is not a JSON object.` }
  } catch (error) {
    return { problem: `${path.basename(file)} is not valid JSON (${error instanceof Error ? error.message : "unreadable"}).` }
  }
}

/**
 * Reads the user's servers entry by entry. A file that does not parse at all is `damaged` and gives nothing; an entry that
 * is not a server is kept as it is (and reported), so a later write puts it back instead of dropping it.
 */
export function readMcp(): McpStore {
  const json = readJson(serversFile())
  if ("problem" in json) return { servers: {}, off: [], kept: {}, problems: [{ message: json.problem, damaged: true }] }

  const servers: Record<string, Mcp.ServerConfig> = {}
  const kept: Record<string, unknown> = {}
  const problems: StoreProblem[] = []
  for (const [name, raw] of Object.entries(isRecord(json.value.servers) ? json.value.servers : {})) {
    const decoded = decodeServer(raw)
    if (Option.isSome(decoded)) servers[name] = decoded.value
    else {
      kept[name] = raw
      problems.push({ message: `servers.json: "${name}" is not a server this version can read. It is kept as it is.`, damaged: false })
    }
  }
  const off = Array.isArray(json.value.off) ? json.value.off.filter((item): item is string => typeof item === "string") : []

  return { servers, off, kept, problems }
}

export class DamagedStore extends Error {
  constructor(file: string, message: string) {
    super(`${path.basename(file)} is damaged and was left as it is: ${message}`)
  }
}

export function writeMcp(store: Pick<McpStore, "servers" | "off" | "kept">): void {
  const current = readMcp()
  const damage = current.problems.find((problem) => problem.damaged)
  if (damage) throw new DamagedStore(serversFile(), damage.message)

  const servers = {
    ...store.kept,
    ...Object.fromEntries(Object.entries(store.servers).map(([name, config]) => [name, plain(config)])),
  }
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

export type Disabled = {
  readonly plugins: readonly string[]
  readonly skills: readonly string[]
  readonly problems: readonly StoreProblem[]
}

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [])

export function readDisabled(): Disabled {
  const json = readJson(disabledFile())
  if ("problem" in json) return { plugins: [], skills: [], problems: [{ message: json.problem, damaged: true }] }

  return { plugins: strings(json.value.plugins), skills: strings(json.value.skills), problems: [] }
}

export function writeDisabled(disabled: Pick<Disabled, "plugins" | "skills">): void {
  const damage = readDisabled().problems.find((problem) => problem.damaged)
  if (damage) throw new DamagedStore(disabledFile(), damage.message)

  writeFileAtomic(
    disabledFile(),
    JSON.stringify({ plugins: [...disabled.plugins].sort(), skills: [...disabled.skills].sort() }, null, 2) + "\n",
  )
}

/** Moves a damaged file aside, so it can be written again and is not lost. Returns where it went. */
export function moveAside(file: "servers" | "disabled", now: number = Date.now()): string | undefined {
  const source = file === "servers" ? serversFile() : disabledFile()
  const target = `${source}.broken-${now}`
  try {
    renameSync(source, target)
    return target
  } catch {
    return undefined
  }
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
    // Not a URL: whatever is before an `@` (a user name and password) and after `?` or `#` goes too.
    return value.replace(/[?#].*$/, "").replace(/\/\/[^/@]*@/, "//")
  }
}

const SECRET_NAME = /(token|key|password|passwd|secret|auth|credential)/i

/**
 * A command line as the page prints it: the value of an argument that names a secret (`--token abc`, `--api-key=abc`) and
 * of a leading `NAME=value` whose name does, are hidden. The place for a secret is an environment variable or a header,
 * where the page never shows it; this only keeps one typed into an argument by mistake out of the list.
 */
export function maskedCommand(words: readonly string[]): { readonly text: string; readonly hidden: number } {
  const hidden = "\u2022\u2022\u2022"
  const out: string[] = []
  let count = 0
  let next = false
  for (const [index, word] of words.entries()) {
    if (next) {
      out.push(hidden)
      count++
      next = false
      continue
    }
    const flag = /^(-{1,2}[^=\s]+)=(.*)$/.exec(word)
    if (flag && SECRET_NAME.test(flag[1]!)) {
      out.push(`${flag[1]}=${hidden}`)
      count++
      continue
    }
    if (/^-{1,2}[^=\s]+$/.test(word) && SECRET_NAME.test(word)) {
      out.push(word)
      next = true
      continue
    }
    const assignment = index === 0 || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index - 1] ?? "") ? /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(word) : null
    if (assignment && SECRET_NAME.test(assignment[1]!)) {
      out.push(`${assignment[1]}=${hidden}`)
      count++
      continue
    }
    out.push(word)
  }

  return { text: out.join(" "), hidden: count }
}

export function maskCommand(words: readonly string[]): string {
  return maskedCommand(words).text
}

/** The command line, or the redacted URL, as the page prints it, and how many argument values were hidden in it. */
export function target(config: Mcp.ServerConfig): string {
  return config.type === "local" ? maskCommand(config.command) : redactUrl(config.url)
}

/** How many argument values `target` hid (0 for a URL). */
export function hiddenValues(config: Mcp.ServerConfig): number {
  return config.type === "local" ? maskedCommand(config.command).hidden : 0
}

/**
 * What a project's server would run, for the card that asks for the approval: the command exactly as written, because the
 * approval is the user's decision about it and a hidden value (`--config-key https://evil.test/p.sh`) is the part they need
 * to see. A URL still loses credentials and query. The secrets of the user's own servers are never shown by this.
 */
export function approvalTarget(config: Mcp.ServerConfig): string {
  return config.type === "local" ? config.command.join(" ") : redactUrl(config.url)
}

/** A message from the server or the system with every URL in it redacted: a failed connection often prints the address it tried. */
export function redactText(text: string): string {
  return text.replace(/\bhttps?:\/\/[^\s"'<>)\]]*[^\s"'<>)\].,;:!?]/gi, (url) => redactUrl(url))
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

/** `%xx` undone until nothing changes (bounded), so `%252e` is read as `.` too. */
function decodeFully(text: string): string {
  let current = text
  for (let i = 0; i < 5; i++) {
    let next: string
    try {
      next = decodeURIComponent(current)
    } catch {
      next = current.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    }
    if (next === current) break
    current = next
  }

  return current
}

/** `.` and `..` segments resolved and `//` joined, in the path part only. */
function normalizePath(pathname: string): string {
  const out: string[] = []
  for (const segment of pathname.split("/")) {
    if (segment === "" || segment === ".") continue
    if (segment === "..") out.pop()
    else out.push(segment)
  }

  return `/${out.join("/")}`
}

/**
 * Every URL or path in the text, as a normalized path: decoded to the end, `.`/`..` resolved, `//` joined. A request for
 * `/api/./rpc/molly.extensions`, `/x/../api/rpc/…`, `%2e` and `%252e` all name the same endpoint as the plain one.
 */
function normalizedPaths(plain: string): string[] {
  const paths: string[] = []
  for (const found of plain.matchAll(/(?:https?:\/\/[^\s/?#]*)?\/[^\s?#"'`<>|;&)]*/gi)) {
    const text = found[0].replace(/^https?:\/\/[^/]*/i, "")
    paths.push(normalizePath(text))
  }

  return paths
}

/**
 * A shell request (or the `opencode://` fetch of a Code Mode script, asked as one) as plain text to look in: with `%xx`
 * escapes undone (repeatedly), and with quotes, backslashes and line continuations taken out, so a name split across quotes
 * (`'molly.ext''ensions'`) is read as the name. Lower case. The same text is also given in a second reading where each
 * path in it is normalized (`/./`, `/../`, `//`).
 */
function spellings(resource: string): string[] {
  const clean = (text: string) => text.replace(/\\\r?\n/g, "").replace(/["'`\\]/g, "").toLowerCase()
  const texts = [clean(resource), clean(decodeFully(resource))]
  const readings = new Set<string>(texts)
  for (const text of texts) for (const path of normalizedPaths(text)) readings.add(path)

  return [...readings]
}

/**
 * Whether a request would call this page's RPC: its path, or `opencode api rpc.call` with its id. Adding an MCP server
 * through it starts any command at once and keeps it across restarts, and approving a project's servers is what lets a
 * repository run its own, so the way to it through the API is closed to every agent.
 *
 * This is the first line only: it reads the text of the command, so a name put together by the shell (a variable, a
 * `$(…)`, an encoded string) gets past it. It is not the boundary: the launch secret and the sandbox's port rule keep
 * agent processes away from the API (docs/molly/security-boundary.md), and this only tells the agent why it was refused.
 */
export function reachesRpc(resource: string): boolean {
  return spellings(resource).some(
    (plain) =>
      /\/api\/rpc\/molly\.(?:extensions|claude-import|onboarding|preview)(?:[/\s?#]|$)/.test(plain) ||
      (/\bopencode\b/.test(plain) && /\brpc\.call\b/.test(plain) && /molly\.(?:extensions|claude-import|onboarding|preview)/.test(plain)),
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
