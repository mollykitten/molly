export * as ClaudeStore from "./claude-import-store.js"

import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { applyEdits, modify, parse } from "jsonc-parser"
import { writeFileAtomic } from "@opencode/plugin-molly-sandbox/user-config"
import type { MollyClaudeImport } from "@opencode/schema/molly-claude-import"
import { ClaudeModels } from "./claude-import-models.js"
import { ClaudeSources } from "./claude-import-sources.js"
import { ExtensionsStore } from "./extensions-store.js"
import { MollyHome } from "./home.js"

/**
 * What the import writes in Molly's own folder, and how an item is compared with what is already there.
 *
 * - `$MOLLY_HOME/AGENTS.md`: the global instructions;
 * - `$MOLLY_HOME/agents/<id>.md`: an agent, in Molly's own header (see `renderAgent`), the body as it was;
 * - `$MOLLY_HOME/skills/<id>/…`: a skill's folder, file for file;
 * - `$MOLLY_HOME/mcp/servers.json`: a server (the file the Extensions page keeps; secrets are 0600 there like every value);
 * - `$MOLLY_HOME/imports/claude.json`: what was imported, by key, with the hash and the time.
 *
 * All of it sits in `$MOLLY_HOME`, which agents cannot write. Nothing in Molly refers to a file of Claude's afterwards.
 */

export const RECORD_FILE = "claude.json"
const PREVIEW_LINES = 12
const PREVIEW_CHARS = 700

// --- the record ------------------------------------------------------------------------------------------------------

export interface Recorded {
  readonly kind: MollyClaudeImport.Kind
  readonly name: string
  readonly hash: string
  readonly importedAt: number
  readonly into: string
}

export type Record_ = Readonly<Record<string, Recorded>>

export const recordFile = () => path.join(MollyHome.imports(), RECORD_FILE)

export function readRecord(): Record_ {
  const read = ClaudeSources.readRegular(recordFile(), 1024 * 1024)
  if (read.kind !== "text") return {}
  try {
    const parsed: unknown = JSON.parse(read.text)
    const items = typeof parsed === "object" && parsed !== null && "items" in parsed ? (parsed as { items: unknown }).items : undefined
    if (typeof items !== "object" || items === null) return {}
    const out: Record<string, Recorded> = {}
    for (const [key, value] of Object.entries(items)) {
      const item = value as Partial<Recorded>
      if (typeof item.hash === "string" && typeof item.importedAt === "number" && typeof item.name === "string" && typeof item.kind === "string")
        out[key] = { kind: item.kind as MollyClaudeImport.Kind, name: item.name, hash: item.hash, importedAt: item.importedAt, into: typeof item.into === "string" ? item.into : "" }
    }
    return out
  } catch {
    return {}
  }
}

export function writeRecord(record: Record_): void {
  writeFileAtomic(recordFile(), JSON.stringify({ version: 1, items: record }, null, 2) + "\n")
}

// --- agents ----------------------------------------------------------------------------------------------------------

/** A string as a YAML scalar. JSON strings are YAML, so no escaping rule of our own is needed. */
const scalar = (value: string) => JSON.stringify(value)

/**
 * The file Molly keeps for an imported agent. The body is the Claude file's own text, untouched. The header is Molly's:
 * `mode: subagent`, the model when one was mapped, and what the Claude file said (`claude-model`, `claude-tools`,
 * `claude-disallowed-tools`, `claude-source`) so a later import can tell what changed and the tool limits can be applied.
 */
export function renderAgent(agent: ClaudeSources.Agent, id: string, mapping: ClaudeModels.Mapping | undefined): string {
  const lines = [
    "---",
    `name: ${scalar(id)}`,
    `description: ${scalar(agent.description)}`,
    "mode: subagent",
    ...(mapping?.mapped ? [`model: ${scalar(mapping.mapped)}`] : []),
    ...(agent.color ? [`claude-color: ${scalar(agent.color)}`] : []),
    ...(agent.model ? [`claude-model: ${scalar(agent.model)}`] : []),
    ...(agent.tools ? [`claude-tools: ${scalar(agent.tools.join(", "))}`] : []),
    ...(agent.disallowedTools ? [`claude-disallowed-tools: ${scalar(agent.disallowedTools.join(", "))}`] : []),
    `claude-source: ${scalar(agent.source)}`,
    "---",
  ]
  return `${lines.join("\n")}\n${agent.body.replace(/^\r?\n/, "")}`
}

export interface Rule {
  readonly action: string
  readonly resource: string
  readonly effect: "allow" | "deny" | "ask"
}

const TOOL = /^([A-Za-z_][A-Za-z0-9_]*)(?:\((.*)\))?$/

/** The Molly actions a Claude tool name stands for. */
const ACTIONS: Readonly<Record<string, readonly string[]>> = {
  Edit: ["edit", "patch"],
  MultiEdit: ["edit", "patch"],
  NotebookEdit: ["edit", "patch"],
  Write: ["write"],
  Bash: ["shell"],
  WebFetch: ["webfetch"],
  WebSearch: ["websearch"],
}

/** The tools Molly has a rule for. Read, Grep, Glob and the like are not restricted by a list that omits them. */
const LIMITED = ["edit", "patch", "write", "shell", "webfetch", "websearch"] as const

/**
 * The permission rules for a Claude agent's `tools` list (an allow-list) and `disallowedTools`. A tool the list leaves out
 * is denied (edits, writes, shell, web); `Bash(rg *)` allows that command pattern and nothing else of the shell. A name
 * Molly has no rule for (`Read`, `Task`, `mcp__…`) changes nothing. The last matching rule wins, so the denies come first.
 * These are rules like the ones a user writes: a wider rule the user adds later still applies after them.
 */
export function rulesFor(tools: readonly string[] | undefined, disallowed: readonly string[] | undefined): { readonly rules: Rule[]; readonly notes: string[] } {
  const rules: Rule[] = []
  const notes: string[] = []
  if (tools) {
    const allowed = new Set<string>()
    const shellPatterns: string[] = []
    let shellAll = false
    for (const entry of tools) {
      const match = TOOL.exec(entry.trim())
      const name = match?.[1]
      if (!name) continue
      for (const action of ACTIONS[name] ?? []) {
        allowed.add(action)
        if (action === "shell") {
          if (match?.[2]) shellPatterns.push(match[2].replace(/:\*$/, " *"))
          else shellAll = true
        }
      }
    }
    for (const action of LIMITED) {
      if (action === "shell") {
        if (shellAll) continue
        rules.push({ action, resource: "*", effect: "deny" })
        for (const pattern of shellPatterns) rules.push({ action, resource: pattern, effect: "allow" })
        continue
      }
      if (!allowed.has(action)) rules.push({ action, resource: "*", effect: "deny" })
    }
    if (rules.length > 0) notes.push("Its tool list is applied as permission rules (what it leaves out is denied).")
  }
  for (const entry of disallowed ?? []) {
    const match = TOOL.exec(entry.trim())
    const name = match?.[1]
    if (!name || match?.[2]) continue
    for (const action of ACTIONS[name] ?? []) rules.push({ action, resource: "*", effect: "deny" })
  }
  return { rules, notes }
}

export interface StoredAgent {
  readonly id: string
  readonly file: string
  readonly text: string
}

/** The agent files in `$MOLLY_HOME/agents`, read without following links. */
export function readStoredAgents(): StoredAgent[] {
  const dir = MollyHome.agents()
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const out: StoredAgent[] = []
  for (const name of names.toSorted()) {
    if (!name.endsWith(".md")) continue
    const file = path.join(dir, name)
    const read = ClaudeSources.readRegular(file, ClaudeSources.MAX_TEXT)
    if (read.kind === "text") out.push({ id: name.slice(0, -3), file, text: read.text })
  }
  return out
}

// --- what Molly has now ----------------------------------------------------------------------------------------------

export interface Existing {
  /** The text of `$MOLLY_HOME/AGENTS.md`, when there is one. */
  readonly instructions?: string
  /** The files of `$MOLLY_HOME/agents`, by id. */
  readonly agents: ReadonlyMap<string, string>
  /** Ids of agents Molly has that are not from that folder: built in, or from a config file. */
  readonly otherAgents: ReadonlySet<string>
  /** The hash of each skill folder of `$MOLLY_HOME/skills`, by id. */
  readonly skills: ReadonlyMap<string, string>
  /** Ids of skills Molly has that are not from that folder. */
  readonly otherSkills: ReadonlySet<string>
  /** The servers of `servers.json`, by name, as the canonical text of their config. */
  readonly servers: ReadonlyMap<string, string>
  /** Names of servers that are defined some other way (config files, the running set). */
  readonly otherServers: ReadonlySet<string>
  /** What a project's own config defines under a name: the canonical text of the server, when it does. */
  readonly projectServer?: (directory: string, name: string) => string | undefined
  readonly record: Record_
}

export function skillHash(files: readonly ClaudeSources.SkillFile[]): string {
  return ClaudeSources.hash(...files.toSorted((a, b) => a.path.localeCompare(b.path)).flatMap((file) => [file.path, file.bytes]))
}

/** The skill folders of `$MOLLY_HOME/skills`, hashed the way an imported skill is. */
export function readStoredSkills(): Map<string, string> {
  const root = MollyHome.skills()
  const out = new Map<string, string>()
  let names: string[]
  try {
    names = readdirSync(root)
  } catch {
    return out
  }
  for (const name of names) {
    const folder = ClaudeSources.readSkillFolder(path.join(root, name))
    if ("files" in folder) out.set(name, skillHash(folder.files))
  }
  return out
}

export const serverText = (config: unknown) => ExtensionsStore.canonical(config)

// --- previews --------------------------------------------------------------------------------------------------------

export function previewOf(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n")
  let out = lines.slice(0, PREVIEW_LINES).join("\n")
  if (out.length > PREVIEW_CHARS) out = out.slice(0, PREVIEW_CHARS)
  return out.length < text.trim().length ? `${out.trimEnd()}\n…` : out.trimEnd()
}

/** What a server is, with every value that may be a secret left out: the command (arguments masked) or the URL without credentials, and the names of variables and headers. */
export function previewServer(server: ClaudeSources.McpServer): { readonly preview: string; readonly secrets: string[] } {
  const config = server.config
  if (config.type === "local") {
    const names = Object.keys(config.environment ?? {})
    return {
      preview: [ExtensionsStore.maskCommand(config.command), ...(names.length > 0 ? [`env: ${names.join(", ")} (values hidden)`] : [])].join("\n"),
      secrets: names,
    }
  }
  const headers = Object.keys(config.headers ?? {})
  const oauthSecret = config.oauth && "client_secret" in config.oauth ? ["oauth.client_secret"] : []
  return {
    preview: [ExtensionsStore.redactUrl(config.url), ...(headers.length > 0 ? [`headers: ${headers.join(", ")} (values hidden)`] : [])].join("\n"),
    secrets: [...headers, ...oauthSecret],
  }
}

// --- the plan --------------------------------------------------------------------------------------------------------

export interface Planned {
  readonly item: MollyClaudeImport.Item
  /** What `apply` writes. The candidate is kept whole, secrets included; it never goes to the window. */
  readonly write:
    | { readonly kind: "instructions"; readonly text: string }
    | { readonly kind: "agent"; readonly agent: ClaudeSources.Agent; readonly mapping: ClaudeModels.Mapping | undefined; readonly id: string }
    | { readonly kind: "skill"; readonly skill: ClaudeSources.Skill }
    | { readonly kind: "mcp"; readonly server: ClaudeSources.McpServer }
}

export interface Candidates {
  readonly instructions?: ClaudeSources.Instructions
  readonly agents: readonly ClaudeSources.Agent[]
  readonly skills: readonly ClaudeSources.Skill[]
  readonly mcp?: ClaudeSources.McpFound
}

function conflictOf(input: {
  readonly key: string
  readonly hash: string
  /** The hash of what Molly has at the target, when something is there. */
  readonly present?: string
  readonly builtin: boolean
  readonly record: Record_
}): { readonly conflict: MollyClaudeImport.Conflict; readonly importedAt?: number } {
  const before = input.record[input.key]
  if (input.present !== undefined) {
    if (input.present === input.hash) return { conflict: "same", ...(before ? { importedAt: before.importedAt } : {}) }
    if (before) return { conflict: "changed", importedAt: before.importedAt }
    return { conflict: "exists" }
  }
  if (input.builtin) return { conflict: "builtin" }
  return { conflict: "none" }
}

export function plan(candidates: Candidates, existing: Existing, models: ClaudeModels.Context): Planned[] {
  const out: Planned[] = []
  const { record } = existing

  if (candidates.instructions) {
    const text = candidates.instructions.text
    const hash = ClaudeSources.hash("instructions", text)
    const present = existing.instructions === undefined ? undefined : existing.instructions === text ? hash : ClaudeSources.hash("other", existing.instructions)
    const found = conflictOf({ key: "instructions", hash, present, builtin: false, record })
    out.push({
      item: {
        key: "instructions",
        kind: "instructions",
        name: "CLAUDE.md",
        source: candidates.instructions.source,
        hash,
        preview: previewOf(text),
        size: Buffer.byteLength(text),
        notes: [],
        secrets: [],
        ...found,
      },
      write: { kind: "instructions", text },
    })
  }

  for (const agent of candidates.agents) {
    const key = `agent:${agent.source.split("/").at(-1)}`
    const mapping = ClaudeModels.map(agent.model, models)
    const id = agent.name
    const valid = ClaudeSources.AGENT_NAME.test(id)
    const rendered = renderAgent(agent, id, mapping)
    const hash = ClaudeSources.hash("agent", rendered)
    const stored = existing.agents.get(id)
    const found = conflictOf({
      key,
      hash,
      present: stored === undefined ? undefined : ClaudeSources.hash("agent", stored),
      builtin: existing.otherAgents.has(id),
      record,
    })
    const rules = rulesFor(agent.tools, agent.disallowedTools)
    const notes = [
      ...(mapping ? [mapping.note] : []),
      ...rules.notes,
      ...(agent.ignored.length > 0 ? [`Not carried over: ${agent.ignored.join(", ")}.`] : []),
    ]
    out.push({
      item: {
        key,
        kind: "agent",
        name: id,
        source: agent.source,
        hash,
        preview: previewOf(`${agent.description}\n\n${agent.body.trim()}`),
        size: Buffer.byteLength(rendered),
        notes,
        secrets: [],
        ...(mapping ? { model: { claude: mapping.claude, ...(mapping.mapped ? { mapped: mapping.mapped } : {}), note: mapping.note } } : {}),
        ...(valid ? {} : { blocked: "Its name has characters Molly does not accept (letters, digits, . - and _)." }),
        ...found,
      },
      write: { kind: "agent", agent, mapping, id },
    })
  }

  for (const skill of candidates.skills) {
    const key = `skill:${skill.origin}:${skill.id}`
    const hash = ClaudeSources.hash("skill", skillHash(skill.files))
    const stored = existing.skills.get(skill.id)
    const found = conflictOf({
      key,
      hash,
      present: stored === undefined ? undefined : ClaudeSources.hash("skill", stored),
      builtin: existing.otherSkills.has(skill.id),
      record,
    })
    const scripts = skill.files.filter((file) => file.path !== "SKILL.md" && !/\.(md|txt)$/i.test(file.path))
    out.push({
      item: {
        key,
        kind: "skill",
        name: skill.name === skill.id ? skill.id : `${skill.name} (${skill.id})`,
        source: skill.source,
        hash,
        preview: previewOf(skill.description ?? Buffer.from(skill.files.find((file) => file.path === "SKILL.md")?.bytes ?? []).toString("utf8")),
        size: skill.files.reduce((sum, file) => sum + file.bytes.byteLength, 0),
        notes: [
          ...(skill.origin !== "user" ? [`From the plugin ${skill.origin.slice("plugin:".length)}.`] : []),
          ...(scripts.length > 0 ? [`${scripts.length} supporting file${scripts.length === 1 ? "" : "s"} (scripts, data): copied, but commands cannot read Molly's own folder, so scripts will not run from there.`] : []),
          ...(skill.left.length > 0 ? [`Left behind: ${skill.left.slice(0, 4).join("; ")}${skill.left.length > 4 ? "; …" : ""}.`] : []),
        ],
        secrets: [],
        files: skill.files.length,
        ...found,
      },
      write: { kind: "skill", skill },
    })
  }

  for (const server of candidates.mcp?.servers ?? []) {
    const key = `mcp:${server.origin}:${server.project ? `${server.project}:` : ""}${server.name}`
    const hash = ClaudeSources.hash("mcp", serverText(server.config))
    const view = previewServer(server)
    const isProject = server.origin === "project"
    const stored = isProject && server.project ? existing.projectServer?.(server.project, server.name) : existing.servers.get(server.name)
    const found = conflictOf({
      key,
      hash,
      present: stored === undefined ? undefined : ClaudeSources.hash("mcp", stored),
      builtin: !isProject && existing.otherServers.has(server.name),
      record,
    })
    const project = server.project
    const exists = project ? isDirectory(project) : true
    const blocked = isProject
      ? !exists
        ? "The project's folder is not there."
        : hasSecrets(server)
          ? "It carries a secret (an environment value, a header or a URL with credentials), and a project's file is part of the repository."
          : undefined
      : undefined
    out.push({
      item: {
        key,
        kind: "mcp",
        name: server.name,
        source: server.source,
        hash,
        preview: view.preview,
        size: Buffer.byteLength(serverText(server.config)),
        notes: [
          ...server.notes,
          ...(isProject && !blocked ? ["Goes into the project's own config; Molly asks you to approve it the first time that project opens."] : []),
          ...(server.config.type === "remote" && !server.config.headers ? ["Sign in again in Settings → Extensions if it needs it: Claude's sign-in is not read."] : []),
        ],
        secrets: view.secrets,
        ...(project ? { project: { directory: project, exists } } : {}),
        ...(blocked ? { blocked } : {}),
        ...found,
      },
      write: { kind: "mcp", server },
    })
  }

  for (const blocked of candidates.mcp?.blocked ?? []) {
    out.push({
      item: {
        key: `mcp:${blocked.origin}:${blocked.project ? `${blocked.project}:` : ""}${blocked.name}`,
        kind: "mcp",
        name: blocked.name,
        source: blocked.source,
        hash: ClaudeSources.hash("blocked", blocked.reason),
        preview: "",
        size: 0,
        notes: [],
        secrets: [],
        conflict: "none",
        blocked: blocked.reason,
        ...(blocked.project ? { project: { directory: blocked.project, exists: isDirectory(blocked.project) } } : {}),
      },
      write: { kind: "mcp", server: { name: blocked.name, origin: blocked.origin, source: blocked.source, config: { type: "local", command: [] }, notes: [] } },
    })
  }

  return out
}

function isDirectory(directory: string) {
  try {
    return lstatSync(directory).isDirectory()
  } catch {
    return false
  }
}

const SECRETISH = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@|[?#]/i

/** Whether a server definition holds a value that must not be written into a repository file. */
export function hasSecrets(server: ClaudeSources.McpServer): boolean {
  const config = server.config
  if (config.type === "local") {
    if (Object.keys(config.environment ?? {}).length > 0) return true
    return ExtensionsStore.maskedCommand(config.command).hidden > 0
  }
  return Object.keys(config.headers ?? {}).length > 0 || config.oauth?.client_secret !== undefined || SECRETISH.test(config.url)
}

// --- writes ----------------------------------------------------------------------------------------------------------

export function writeInstructions(text: string, mode: "write" | "append"): void {
  const file = MollyHome.instructions()
  let next = text
  if (mode === "append") {
    const current = ClaudeSources.readRegular(file, ClaudeSources.MAX_TEXT * 4)
    if (current.kind === "refused") throw new Error(current.reason)
    if (current.kind === "text") next = `${current.text.trimEnd()}\n\n---\n\n${text}`
  }
  writeFileAtomic(file, next)
}

export function writeAgentFile(id: string, text: string): string {
  const file = path.join(MollyHome.agents(), `${id}.md`)
  writeFileAtomic(file, text)
  return file
}

/**
 * A skill folder written whole: the new one is built beside the old and moved into place, so a half-written skill is never
 * there. Files are private (0600): a script loses its executable bit, which is the same thing as not running from here.
 */
export function writeSkillFolder(id: string, files: readonly ClaudeSources.SkillFile[]): string {
  const root = MollyHome.skills()
  const target = path.join(root, id)
  const staging = path.join(root, `.${id}.${process.pid}.new`)
  const old = path.join(root, `.${id}.${process.pid}.old`)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  try {
    chmodSync(root, 0o700)
  } catch {
    // not ours to change
  }
  rmSync(staging, { recursive: true, force: true })
  rmSync(old, { recursive: true, force: true })
  try {
    for (const file of files) {
      const destination = path.join(staging, ...file.path.split("/"))
      // `..` or an absolute path in a name would leave the folder; the scan never produces one, and this refuses it all the same.
      if (!destination.startsWith(staging + path.sep)) throw new Error("A file name leaves the skill's folder.")
      mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 })
      writeFileSync(destination, file.bytes, { mode: 0o600, flag: "wx" })
    }
    const had = lstatExists(target)
    if (had) renameSync(target, old)
    try {
      renameSync(staging, target)
    } catch (error) {
      if (had) renameSync(old, target)
      throw error
    }
    rmSync(old, { recursive: true, force: true })
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
  return target
}

function lstatExists(file: string) {
  try {
    lstatSync(file)
    return true
  } catch {
    return false
  }
}

export function readFileText(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return undefined
  }
}

// --- a project's own config --------------------------------------------------------------------------------------------

const PROJECT_FILES = ["opencode.jsonc", "opencode.json"] as const

/** The config file of a project that is there (the last of the two names wins, as Molly reads them), or where a new one goes. */
function projectFile(directory: string): { readonly file: string; readonly text: string } | { readonly refused: string } {
  let chosen: string | undefined
  for (const name of PROJECT_FILES) {
    const file = path.join(directory, name)
    const read = ClaudeSources.readRegular(file, ClaudeSources.MAX_SMALL_JSON)
    if (read.kind === "refused") return { refused: `${name}: ${read.reason}` }
    if (read.kind === "text") chosen = file
  }
  if (!chosen) return { file: path.join(directory, "opencode.json"), text: "{}\n" }
  const read = ClaudeSources.readRegular(chosen, ClaudeSources.MAX_SMALL_JSON)
  return read.kind === "text" ? { file: chosen, text: read.text } : { refused: "The project's config could not be read." }
}

/** The server a project's own config defines under `name`, as canonical text; undefined when none (or when the file cannot be read). */
export function readProjectServer(directory: string, name: string): string | undefined {
  const found = projectFile(directory)
  if ("refused" in found) return undefined
  try {
    const parsed: unknown = parse(found.text, [], { allowTrailingComma: true })
    const table = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>).mcp : undefined
    const server = typeof table === "object" && table !== null ? (table as Record<string, unknown>)[name] : undefined
    return server === undefined ? undefined : serverText(server)
  } catch {
    return undefined
  }
}

/** Whether a project's folder is one the import may write a file in: a real folder, not Molly's own data, not the home folder itself. */
export function projectFolderProblem(directory: string): string | undefined {
  if (!path.isAbsolute(directory)) return "The project's folder is not an absolute path."
  let real: string
  try {
    if (!lstatSync(directory).isDirectory()) return "The project's folder is not there."
    real = realpathSync(directory)
  } catch {
    return "The project's folder is not there."
  }
  const data = MollyHome.dir()
  const within = (inner: string, outer: string) => inner === outer || inner.startsWith(outer + path.sep)
  if (within(real, data) || within(data, real)) return "The project's folder is Molly's own data folder."
  if (real === realpathSync(os.homedir())) return "The project's folder is the home folder."
  return undefined
}

/** One server added to (or replaced in) a project's config file; the rest of the file, comments included, is left as it was. */
export function writeProjectServer(directory: string, name: string, config: ClaudeSources.McpServer["config"]): string {
  const problem = projectFolderProblem(directory)
  if (problem) throw new Error(problem)
  const found = projectFile(directory)
  if ("refused" in found) throw new Error(found.refused)
  const edits = modify(found.text, ["mcp", name], JSON.parse(JSON.stringify(config)) as unknown, { formattingOptions: { tabSize: 2, insertSpaces: true } })
  writeFileAtomicShared(found.file, applyEdits(found.text, edits))
  return found.file
}

/** A file in a project: written through a temporary file and a rename, keeping the mode the file had (a repository file is not private). */
function writeFileAtomicShared(file: string, text: string): void {
  let mode = 0o644
  try {
    mode = lstatSync(file).mode & 0o777
  } catch {
    // a new file
  }
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    writeFileSync(temporary, text, { mode, flag: "wx" })
    renameSync(temporary, file)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}
