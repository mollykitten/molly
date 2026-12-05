export * as ClaudeSources from "./claude-import-sources.js"

import { createHash } from "node:crypto"
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import matter from "gray-matter"

/**
 * What is read from the Claude Code setup, exactly, and how. Every function takes `home` so a test (and the e2e) points it
 * at a made-up home; none of them is called before the user opens the import screen.
 *
 * Files read:
 * - `~/.claude/CLAUDE.md`
 * - `~/.claude/agents/*.md`
 * - `~/.claude/skills/<name>/` (the folder's regular files)
 * - `~/.claude/settings.json`: ONLY the key `enabledPlugins`
 * - `~/.claude/plugins/installed_plugins.json`, and for each enabled plugin its `.claude-plugin/plugin.json` (the `skills`
 *   key only) and its skill folders
 * - `~/.claude.json`: ONLY the keys `mcpServers` and `projects.<folder>.mcpServers`
 * - `~/Library/Application Support/Claude/claude_desktop_config.json`: ONLY the key `mcpServers`
 *
 * Never read: `~/.claude/.credentials.json`, anything in the keychain, `oauthAccount` and every other key of
 * `~/.claude.json`, transcripts, history, backups. A file that is a symbolic link is not followed (`lstat`), one that is not a
 * regular file or is too large is refused, and a file that is not what it should be is reported in fixed words: an error
 * message that quotes the file is never shown, because the file may hold a secret.
 */

/** A text file: CLAUDE.md, an agent, a SKILL.md. */
export const MAX_TEXT = 1024 * 1024
/** One file that comes with a skill. */
export const MAX_SKILL_FILE = 1024 * 1024
/** All of a skill's files together, and how many. */
export const MAX_SKILL_BYTES = 8 * 1024 * 1024
export const MAX_SKILL_FILES = 200
/** `~/.claude.json` carries history and can be large; the limit is for the whole file, which has to be parsed to reach two keys. */
export const MAX_CLAUDE_JSON = 32 * 1024 * 1024
/** The small json files: settings, the plugin list, a plugin manifest, Claude Desktop's config. */
export const MAX_SMALL_JSON = 4 * 1024 * 1024

export type Read =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "refused"; readonly reason: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** `~/…` for a path inside the home, so no label shows the user's account name. */
export function label(file: string, home = os.homedir()): string {
  const relative = path.relative(home, file)
  return relative === "" ? "~" : !relative.startsWith("..") && !path.isAbsolute(relative) ? path.join("~", relative) : file
}

export const hash = (...parts: Array<string | Uint8Array>) => {
  const sum = createHash("sha256")
  for (const part of parts) sum.update(part).update("\0")
  return sum.digest("hex").slice(0, 16)
}

/**
 * A regular file's text. A link is not followed, and a file that is not regular or is over `max` is refused with the
 * reason. `ENOENT` is `missing`. Any other failure to read is refused without the system's message (it names a path).
 */
export function readRegular(file: string, max: number): Read {
  let info
  try {
    info = lstatSync(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR")
      return { kind: "missing" }
    return { kind: "refused", reason: "It could not be read." }
  }
  if (info.isSymbolicLink()) return { kind: "refused", reason: "It is a symbolic link, and links are not followed." }
  if (!info.isFile()) return { kind: "refused", reason: "It is not a regular file." }
  if (info.size > max) return { kind: "refused", reason: `It is larger than ${Math.round(max / 1024 / 1024)} MB.` }
  try {
    return { kind: "text", text: readFileSync(file, "utf8") }
  } catch {
    return { kind: "refused", reason: "It could not be read." }
  }
}

export type Json = { readonly value: Record<string, unknown> } | { readonly missing: true } | { readonly refused: string }

/** A json file's top-level object, in fixed words when it is not one. */
export function readJson(file: string, max: number): Json {
  const read = readRegular(file, max)
  if (read.kind === "missing") return { missing: true }
  if (read.kind === "refused") return { refused: read.reason }
  try {
    const parsed: unknown = JSON.parse(read.text)
    return isRecord(parsed) ? { value: parsed } : { refused: "It is not a JSON object." }
  } catch {
    return { refused: "It is not valid JSON." }
  }
}

// --- frontmatter -----------------------------------------------------------------------------------------------------

/** The YAML header of an agent or a skill. */
export const MAX_HEADER = 64 * 1024

const ANCHOR = /(?::|-|\[|,|\{)[ \t]*[&*][A-Za-z0-9_-]+(?=[ \t]|$|,|\]|\})/

/**
 * Whether a YAML header uses an anchor or an alias outside a block scalar (`key: |` and `key: >`, whose lines are plain text:
 * a `- *foo bar* baz` in one is prose, not an alias).
 */
export function usesAnchors(header: string): boolean {
  let block: number | undefined
  for (const line of header.split(/\r?\n/)) {
    const indent = line.length - line.trimStart().length
    if (block !== undefined) {
      if (line.trim() === "" || indent > block) continue
      block = undefined
    }
    if (ANCHOR.test(line)) return true
    if (/(?::|-)[ \t]+[|>][+-]?\d*[ \t]*$/.test(line)) block = indent
  }
  return false
}

export interface Markdown {
  readonly data: Readonly<Record<string, unknown>>
  readonly body: string
}

/**
 * A markdown file with an optional YAML header. The opening line must be exactly `---`: gray-matter reads a language name
 * after it (`---js`) and runs that language's engine, and a file from outside has no business choosing one.
 */
export function parseMarkdown(text: string): Markdown | undefined {
  const plain = text.replace(/^﻿/, "")
  if (!plain.startsWith("---")) return { data: {}, body: plain }
  if (!/^---[ \t]*\r?\n/.test(plain)) return undefined
  // A YAML header of a file from outside is small and plain: no anchors or aliases (a nest of them grows without a bound
  // when it is read), and nothing near the size of the file limit.
  const header = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---/.exec(plain)?.[1] ?? ""
  if (header.length > MAX_HEADER || usesAnchors(header)) return undefined
  try {
    const parsed = matter(plain, {})
    return { data: isRecord(parsed.data) ? parsed.data : {}, body: parsed.content }
  } catch {
    return undefined
  }
}

/** A comma list, where a comma inside parentheses belongs to the entry: `Read, Bash(git log *, git diff *)` is two entries. */
function splitList(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let current = ""
  for (const char of value) {
    if (char === "(") depth++
    else if (char === ")") depth = Math.max(0, depth - 1)
    if (char === "," && depth === 0) {
      out.push(current)
      current = ""
    } else current += char
  }
  out.push(current)
  return out.map((part) => part.trim()).filter((part) => part !== "")
}

const words = (value: unknown): string[] | undefined => {
  if (typeof value === "string") {
    const parts = splitList(value)
    return parts.length > 0 ? parts : undefined
  }
  if (Array.isArray(value)) {
    const parts = value.filter((item): item is string => typeof item === "string" && item.trim() !== "").map((item) => item.trim())
    return parts.length > 0 ? parts : undefined
  }
  return undefined
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined)

// --- CLAUDE.md -------------------------------------------------------------------------------------------------------

export interface Instructions {
  readonly text: string
  readonly source: string
}

export type Found<T> = { readonly items: ReadonlyArray<T>; readonly problems: ReadonlyArray<{ readonly source: string; readonly message: string }> }

export const claudeDir = (home: string) => path.join(home, ".claude")

export function readInstructions(home = os.homedir()): { readonly item?: Instructions; readonly problems: Found<never>["problems"] } {
  const file = path.join(claudeDir(home), "CLAUDE.md")
  const read = readRegular(file, MAX_TEXT)
  if (read.kind === "missing") return { problems: [] }
  if (read.kind === "refused") return { problems: [{ source: label(file, home), message: read.reason }] }
  if (read.text.trim() === "") return { problems: [{ source: label(file, home), message: "It is empty." }] }
  return { item: { text: read.text, source: label(file, home) }, problems: [] }
}

// --- agents ----------------------------------------------------------------------------------------------------------

export interface Agent {
  /** The name from the file (or the file's name). It is the agent's id in Molly. */
  readonly name: string
  readonly description: string
  /** What the file says in `tools`, as a list; undefined when it says nothing (all tools). */
  readonly tools?: readonly string[]
  readonly disallowedTools?: readonly string[]
  /** The `model` value as written: `sonnet`, `claude-opus-5-5`, `inherit`. */
  readonly model?: string
  readonly color?: string
  /** The text after the header, as it is in the file. */
  readonly body: string
  /** The file's own text, for the hash. */
  readonly raw: string
  readonly source: string
  /** Header fields that have no counterpart in Molly. */
  readonly ignored: readonly string[]
}

/** An agent id is what Molly accepts as a file-friendly name. */
export const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/** Header fields that are read; the rest are listed as not carried over. */
const AGENT_KEYS = new Set(["name", "description", "tools", "disallowedTools", "model", "color"])

export function readAgents(home = os.homedir()): Found<Agent> {
  const dir = path.join(claudeDir(home), "agents")
  const items: Agent[] = []
  const problems: Array<{ source: string; message: string }> = []
  let names: string[]
  try {
    const info = lstatSync(dir)
    if (info.isSymbolicLink() || !info.isDirectory()) {
      return { items, problems: [{ source: label(dir, home), message: info.isSymbolicLink() ? "It is a symbolic link, and links are not followed." : "It is not a folder." }] }
    }
    names = readdirSync(dir)
  } catch (error) {
    return { items, problems: (error as NodeJS.ErrnoException).code === "ENOENT" ? [] : [{ source: label(dir, home), message: "It could not be read." }] }
  }

  for (const entry of names.toSorted()) {
    if (!entry.endsWith(".md")) continue
    const file = path.join(dir, entry)
    const source = label(file, home)
    const read = readRegular(file, MAX_TEXT)
    if (read.kind === "missing") continue
    if (read.kind === "refused") {
      problems.push({ source, message: read.reason })
      continue
    }
    const markdown = parseMarkdown(read.text)
    if (!markdown) {
      problems.push({ source, message: "Its header is not valid." })
      continue
    }
    const name = text(markdown.data.name) ?? entry.slice(0, -3)
    const description = text(markdown.data.description)
    if (!description) {
      problems.push({ source, message: "It has no description." })
      continue
    }
    const tools = words(markdown.data.tools)
    const disallowed = words(markdown.data.disallowedTools)
    const model = text(markdown.data.model)
    const color = text(markdown.data.color)
    items.push({
      name,
      description,
      ...(tools ? { tools } : {}),
      ...(disallowed ? { disallowedTools: disallowed } : {}),
      ...(model ? { model } : {}),
      ...(color ? { color } : {}),
      body: markdown.body,
      raw: read.text,
      source,
      ignored: Object.keys(markdown.data).filter((key) => !AGENT_KEYS.has(key)).toSorted(),
    })
  }
  return { items, problems }
}

// --- skills ----------------------------------------------------------------------------------------------------------

export interface SkillFile {
  /** Relative to the skill folder, with `/`. */
  readonly path: string
  readonly bytes: Uint8Array
}

export interface Skill {
  /** The folder's name: the skill's id in Molly. */
  readonly id: string
  readonly name: string
  readonly description?: string
  /** `user`, or `plugin:<plugin id>`. */
  readonly origin: string
  readonly source: string
  readonly files: readonly SkillFile[]
  /** Files left behind (a link, too big, too many), and why, in a few words. */
  readonly left: readonly string[]
}

export const SKILL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

const SKIP_DIRS = new Set([".git", "node_modules", ".DS_Store"])

/** A skill folder's regular files; nothing is followed, and what does not fit the limits is left behind and said. */
export function readSkillFolder(dir: string): { readonly files: SkillFile[]; readonly left: string[] } | { readonly refused: string } {
  const files: SkillFile[] = []
  const left: string[] = []
  let total = 0
  let truncated = false

  const visit = (current: string, prefix: string, depth: number) => {
    let entries: string[]
    try {
      entries = readdirSync(current).toSorted()
    } catch {
      left.push(`${prefix || "."} (could not be read)`)
      return
    }
    for (const name of entries) {
      if (SKIP_DIRS.has(name)) continue
      // A dotfile (`.env`, `.npmrc`) is not part of a skill, and is the likeliest place for a secret in the folder.
      if (name.startsWith(".")) {
        left.push(`${prefix ? `${prefix}/` : ""}${name} (a hidden file)`)
        continue
      }
      const rel = prefix ? `${prefix}/${name}` : name
      const full = path.join(current, name)
      let info
      try {
        info = lstatSync(full)
      } catch {
        left.push(`${rel} (could not be read)`)
        continue
      }
      if (info.isSymbolicLink()) {
        left.push(`${rel} (a link)`)
        continue
      }
      if (info.isDirectory()) {
        if (depth >= 4) left.push(`${rel}/ (too deep)`)
        else visit(full, rel, depth + 1)
        continue
      }
      if (!info.isFile()) {
        left.push(`${rel} (not a regular file)`)
        continue
      }
      if (info.size > MAX_SKILL_FILE) {
        left.push(`${rel} (over 1 MB)`)
        continue
      }
      if (files.length >= MAX_SKILL_FILES || total + info.size > MAX_SKILL_BYTES) {
        truncated = true
        continue
      }
      try {
        files.push({ path: rel, bytes: readFileSync(full) })
        total += info.size
      } catch {
        left.push(`${rel} (could not be read)`)
      }
    }
  }

  visit(dir, "", 0)
  if (truncated) left.push("more files than the limit allows (200 files, 8 MB in all)")
  if (!files.some((file) => file.path === "SKILL.md")) return { refused: "It has no SKILL.md." }
  return { files, left }
}

function skillFrom(dir: string, id: string, origin: string, home: string): { skill: Skill } | { problem: { source: string; message: string } } {
  const source = label(dir, home)
  const info = (() => {
    try {
      return lstatSync(dir)
    } catch {
      return undefined
    }
  })()
  if (!info) return { problem: { source, message: "It could not be read." } }
  if (info.isSymbolicLink()) return { problem: { source, message: "It is a symbolic link, and links are not followed." } }
  if (!info.isDirectory()) return { problem: { source, message: "It is not a folder." } }
  if (!SKILL_ID.test(id)) return { problem: { source, message: "Its folder name is not usable as a skill id." } }
  const folder = readSkillFolder(dir)
  if ("refused" in folder) return { problem: { source, message: folder.refused } }
  const main = folder.files.find((file) => file.path === "SKILL.md")
  const markdown = main ? parseMarkdown(Buffer.from(main.bytes).toString("utf8")) : undefined
  if (!markdown) return { problem: { source, message: "Its SKILL.md header is not valid." } }
  const description = text(markdown.data.description)
  return {
    skill: {
      id,
      name: text(markdown.data.name) ?? id,
      ...(description ? { description } : {}),
      origin,
      source,
      files: folder.files,
      left: folder.left,
    },
  }
}

/** `<root>/<name>/SKILL.md` for each folder of `root` (a folder with no SKILL.md is not a skill and is not reported). */
function skillsIn(root: string, origin: string, home: string): Found<Skill> {
  const items: Skill[] = []
  const problems: Array<{ source: string; message: string }> = []
  let names: string[]
  try {
    const info = lstatSync(root)
    if (info.isSymbolicLink() || !info.isDirectory()) {
      return { items, problems: [{ source: label(root, home), message: info.isSymbolicLink() ? "It is a symbolic link, and links are not followed." : "It is not a folder." }] }
    }
    names = readdirSync(root)
  } catch (error) {
    return { items, problems: (error as NodeJS.ErrnoException).code === "ENOENT" ? [] : [{ source: label(root, home), message: "It could not be read." }] }
  }
  for (const name of names.toSorted()) {
    if (name.startsWith(".")) continue
    const dir = path.join(root, name)
    try {
      const info = lstatSync(dir)
      if (!info.isDirectory() && !info.isSymbolicLink()) continue
      if (!info.isSymbolicLink() && lstatSync(path.join(dir, "SKILL.md"), { throwIfNoEntry: false }) === undefined) continue
    } catch {
      continue
    }
    const made = skillFrom(dir, name, origin, home)
    if ("skill" in made) items.push(made.skill)
    else problems.push(made.problem)
  }
  return { items, problems }
}

/** The plugin ids that are switched on in `~/.claude/settings.json` (only `enabledPlugins` is looked at). */
export function enabledPlugins(home = os.homedir()): { readonly ids: readonly string[]; readonly problems: Found<never>["problems"] } {
  const file = path.join(claudeDir(home), "settings.json")
  const json = readJson(file, MAX_SMALL_JSON)
  if ("missing" in json) return { ids: [], problems: [] }
  if ("refused" in json) return { ids: [], problems: [{ source: label(file, home), message: json.refused }] }
  const enabled = json.value.enabledPlugins
  if (!isRecord(enabled)) return { ids: [], problems: [] }
  return { ids: Object.entries(enabled).filter(([, on]) => on === true).map(([id]) => id).toSorted(), problems: [] }
}

/** Whether `target` is `root` or inside it, both as real paths (a link in between that leaves the root is not inside). */
function insideReal(target: string, root: string): boolean {
  try {
    const real = realpathSync(target)
    const base = realpathSync(root)
    return real === base || real.startsWith(base + path.sep)
  } catch {
    return false
  }
}

/**
 * Where an installed plugin lives: `plugins.<id>` is an object, or a list of them (the newest is the last). Only a folder
 * that is inside `~/.claude/plugins` once every link on the way is resolved counts: `cache/p` may be a link, and a link that
 * leads out is not a plugin of Claude's.
 */
export function installedPlugins(home = os.homedir(), only?: ReadonlySet<string>): { readonly paths: ReadonlyMap<string, string>; readonly problems: Found<never>["problems"] } {
  const file = path.join(claudeDir(home), "plugins", "installed_plugins.json")
  const json = readJson(file, MAX_SMALL_JSON)
  const paths = new Map<string, string>()
  if ("missing" in json) return { paths, problems: [] }
  if ("refused" in json) return { paths, problems: [{ source: label(file, home), message: json.refused }] }
  const plugins = isRecord(json.value.plugins) ? json.value.plugins : json.value
  const root = path.join(claudeDir(home), "plugins")
  const problems: Array<{ source: string; message: string }> = []
  for (const [id, entry] of Object.entries(plugins)) {
    if (only && !only.has(id)) continue
    const record = Array.isArray(entry) ? entry.filter(isRecord).at(-1) : isRecord(entry) ? entry : undefined
    const install = record ? text(record.installPath) : undefined
    if (!install || !path.isAbsolute(install)) continue
    const resolved = path.resolve(install)
    // A path the file names outside `~/.claude/plugins`, or one that leads out through a link, is not opened.
    if ((resolved !== root && !resolved.startsWith(root + path.sep)) || !insideReal(resolved, root)) {
      problems.push({ source: label(resolved, home), message: "It is not inside ~/.claude/plugins, so it was not opened." })
      continue
    }
    paths.set(id, resolved)
  }
  return { paths, problems }
}

/** The skill folders a plugin names: `skills/` and what `skills` in its manifest adds, each inside the plugin (as a real path). */
function pluginSkillRoots(installPath: string): string[] {
  const roots = [path.join(installPath, "skills")]
  const manifest = readJson(path.join(installPath, ".claude-plugin", "plugin.json"), MAX_SMALL_JSON)
  if ("value" in manifest) {
    const extra = manifest.value.skills
    const list = typeof extra === "string" ? [extra] : Array.isArray(extra) ? extra.filter((item): item is string => typeof item === "string") : []
    for (const item of list) {
      if (!item.startsWith("./")) continue
      const resolved = path.resolve(installPath, item)
      if (resolved === installPath || !resolved.startsWith(installPath + path.sep)) continue
      roots.push(resolved)
    }
  }
  // A root that is a link out of the plugin (`skills -> ../../../somewhere`) is dropped, the default one included.
  return [...new Set(roots)].filter((root) => {
    try {
      lstatSync(root)
    } catch {
      return true
    }
    return insideReal(root, installPath)
  })
}

export function readSkills(home = os.homedir()): Found<Skill> {
  const items: Skill[] = []
  const problems: Array<{ source: string; message: string }> = []

  const own = skillsIn(path.join(claudeDir(home), "skills"), "user", home)
  items.push(...own.items)
  problems.push(...own.problems)

  const enabled = enabledPlugins(home)
  problems.push(...enabled.problems)
  if (enabled.ids.length > 0) {
    const installed = installedPlugins(home, new Set(enabled.ids))
    problems.push(...installed.problems)
    for (const id of enabled.ids) {
      const install = installed.paths.get(id)
      if (!install) continue
      for (const root of pluginSkillRoots(install)) {
        const found = skillsIn(root, `plugin:${id}`, home)
        items.push(...found.items)
        problems.push(...found.problems)
      }
    }
  }
  return { items, problems }
}

// --- MCP servers -----------------------------------------------------------------------------------------------------

export type McpOrigin = "claude-code" | "claude-desktop" | "project"

export interface McpServer {
  readonly name: string
  readonly origin: McpOrigin
  readonly source: string
  /** A project's server: the folder it belongs to. */
  readonly project?: string
  /** What Molly stores. Environment values and headers are in it, and are never sent to the window. */
  readonly config:
    | { readonly type: "local"; readonly command: readonly string[]; readonly environment?: Readonly<Record<string, string>> }
    | {
        readonly type: "remote"
        readonly url: string
        readonly headers?: Readonly<Record<string, string>>
        readonly oauth?: Readonly<Record<string, string | number>>
      }
  /** `sse` and the like: said in the report. */
  readonly notes: readonly string[]
}

export interface McpBlocked {
  readonly name: string
  readonly origin: McpOrigin
  readonly source: string
  readonly project?: string
  readonly reason: string
}

export interface McpFound {
  readonly servers: readonly McpServer[]
  readonly blocked: readonly McpBlocked[]
  readonly problems: Found<never>["problems"]
}

const stringMap = (value: unknown): Record<string, string> | undefined => {
  if (!isRecord(value)) return undefined
  const out: Record<string, string> = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") out[key] = item
    else if (typeof item === "number" || typeof item === "boolean") out[key] = String(item)
  }
  return Object.keys(out).length > 0 ? out : undefined
}

const pick = (record: Record<string, unknown>, ...keys: string[]) => {
  for (const key of keys) if (record[key] !== undefined) return record[key]
  return undefined
}

/** One server entry of Claude's files as a Molly server, or why not. */
export function convertServer(raw: unknown, origin: McpOrigin, source: string, name: string, project?: string): { server: McpServer } | { blocked: McpBlocked } {
  const base = { name, origin, source, ...(project ? { project } : {}) }
  const blocked = (reason: string) => ({ blocked: { ...base, reason } })
  if (!isRecord(raw)) return blocked("It is not a server definition.")
  const type = typeof raw.type === "string" ? raw.type : undefined
  const notes: string[] = []

  if (type === undefined || type === "stdio") {
    if (type === undefined && typeof raw.url === "string") return blocked("It has a URL but no type, which Claude Code itself refuses.")
    const command = text(raw.command)
    if (!command) return blocked("It has no command.")
    const args = Array.isArray(raw.args) ? raw.args.filter((item): item is string => typeof item === "string") : []
    const environment = stringMap(raw.env)
    return { server: { ...base, config: { type: "local", command: [command, ...args], ...(environment ? { environment } : {}) }, notes } }
  }

  if (type === "http" || type === "streamable-http" || type === "sse") {
    const url = text(raw.url)
    if (!url) return blocked("It has no URL.")
    if (!/^https?:\/\//i.test(url)) return blocked("Its URL is not http or https.")
    const headers = stringMap(raw.headers)
    const oauthRaw = isRecord(raw.oauth) ? raw.oauth : undefined
    const oauth: Record<string, string | number> = {}
    if (oauthRaw) {
      const clientId = text(pick(oauthRaw, "clientId", "client_id"))
      const clientSecret = text(pick(oauthRaw, "clientSecret", "client_secret"))
      const scope = text(oauthRaw.scope)
      const port = pick(oauthRaw, "callbackPort", "callback_port")
      const metadata = text(pick(oauthRaw, "authServerMetadataUrl", "auth_server_metadata_url"))
      if (clientId) oauth.client_id = clientId
      if (clientSecret) oauth.client_secret = clientSecret
      if (scope) oauth.scope = scope
      if (typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65535) oauth.callback_port = port
      if (metadata) oauth.auth_server_metadata_url = metadata
    }
    if (type === "sse") notes.push("Claude Code marks SSE servers as deprecated; Molly connects to it as a remote server.")
    return {
      server: {
        ...base,
        config: { type: "remote", url, ...(headers ? { headers } : {}), ...(Object.keys(oauth).length > 0 ? { oauth } : {}) },
        notes,
      },
    }
  }

  if (type === "ws") return blocked("WebSocket servers are not supported in Molly.")
  if (type === "sdk") return blocked("It is an SDK server that lives inside another program.")
  return blocked(`Its type "${type.slice(0, 40)}" is not one Molly knows.`)
}

const NAME_OK = /^[A-Za-z0-9_-]{1,64}$/

/** Names that are properties of every object: never a server's name. */
const PROTOTYPE_NAMES = new Set(["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty"])

function serversOf(table: unknown, origin: McpOrigin, source: string, project: string | undefined, into: { servers: McpServer[]; blocked: McpBlocked[] }) {
  if (!isRecord(table)) return
  for (const [name, raw] of Object.entries(table)) {
    if (!NAME_OK.test(name) || PROTOTYPE_NAMES.has(name)) {
      into.blocked.push({ name: name.slice(0, 64), origin, source, ...(project ? { project } : {}), reason: "Its name has characters Molly does not accept (letters, digits, - and _ only)." })
      continue
    }
    const converted = convertServer(raw, origin, source, name, project)
    if ("server" in converted) into.servers.push(converted.server)
    else into.blocked.push(converted.blocked)
  }
}

/**
 * Claude Code's servers: `mcpServers` and `projects.<folder>.mcpServers` of `~/.claude.json`. The whole file has to be
 * parsed to reach them (JSON has no way to read a part), and what leaves this function is those two tables turned into
 * servers: every other key, `oauthAccount` and the history included, is dropped here and never returned, stored or logged.
 */
export function readClaudeCodeMcp(home = os.homedir()): McpFound {
  const file = path.join(home, ".claude.json")
  const source = label(file, home)
  const found = { servers: [] as McpServer[], blocked: [] as McpBlocked[] }
  const json = readJson(file, MAX_CLAUDE_JSON)
  if ("missing" in json) return { ...found, problems: [] }
  if ("refused" in json) return { ...found, problems: [{ source, message: json.refused }] }

  serversOf(json.value.mcpServers, "claude-code", source, undefined, found)
  if (isRecord(json.value.projects)) {
    for (const [directory, entry] of Object.entries(json.value.projects)) {
      if (!path.isAbsolute(directory) || !isRecord(entry)) continue
      serversOf(entry.mcpServers, "project", source, directory, found)
    }
  }
  return { ...found, problems: [] }
}

export function desktopConfigFile(home = os.homedir()) {
  return path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json")
}

/** Claude Desktop's servers: `mcpServers` of `claude_desktop_config.json`, nothing else of it. */
export function readDesktopMcp(home = os.homedir()): McpFound {
  const file = desktopConfigFile(home)
  const source = label(file, home)
  const found = { servers: [] as McpServer[], blocked: [] as McpBlocked[] }
  const json = readJson(file, MAX_SMALL_JSON)
  if ("missing" in json) return { ...found, problems: [] }
  if ("refused" in json) return { ...found, problems: [{ source, message: json.refused }] }
  serversOf(json.value.mcpServers, "claude-desktop", source, undefined, found)
  return { ...found, problems: [] }
}

export function readMcp(home = os.homedir()): McpFound {
  const code = readClaudeCodeMcp(home)
  const desktop = readDesktopMcp(home)
  return {
    servers: [...code.servers, ...desktop.servers],
    blocked: [...code.blocked, ...desktop.blocked],
    problems: [...code.problems, ...desktop.problems],
  }
}
