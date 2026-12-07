export * as ClaudeStore from "./claude-import-store.js"

import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHmac, randomBytes } from "node:crypto"
import { applyEdits, modify, parse } from "jsonc-parser"
import { writeFileAtomic } from "@molly/plugin-sandbox/user-config"
import type { Mcp } from "@opencode/schema/mcp"
import type { MollyClaudeImport } from "@opencode/schema/molly-claude-import"
import { ClaudeModels } from "./claude-import-models.js"
import { ClaudeSources } from "./claude-import-sources.js"
import { ExtensionDigest } from "./extension-digest.js"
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
  Task: ["subagent"],
  Agent: ["subagent"],
}

/** The tools Molly has a rule for. Read, Grep, Glob and the like are not restricted by a list that omits them. */
const LIMITED = ["edit", "patch", "write", "shell", "webfetch", "websearch", "subagent"] as const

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
    if (rules.length > 0) notes.push("Its tool list is applied as permission rules (what it leaves out is denied: edits, writes, shell, web, other agents).")
  }
  let patterns = 0
  for (const entry of disallowed ?? []) {
    const match = TOOL.exec(entry.trim())
    const name = match?.[1]
    if (!name) continue
    if (match?.[2]) {
      // `Bash(rm *)`: a denied pattern. A shell resource is the command text, so the pattern carries over as it is.
      if (name === "Bash") rules.push({ action: "shell", resource: match[2].replace(/:\*$/, " *"), effect: "deny" })
      else patterns++
      continue
    }
    for (const action of ACTIONS[name] ?? []) rules.push({ action, resource: "*", effect: "deny" })
  }
  if (patterns > 0) notes.push(`${patterns} denied tool pattern${patterns === 1 ? "" : "s"} could not be carried over.`)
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
    // A folder being written (`.<id>.<pid>.new`) is not a skill.
    if (name.startsWith(".")) continue
    const folder = ClaudeSources.readSkillFolder(path.join(root, name))
    if ("files" in folder) out.set(name, skillHash(folder.files))
  }
  return out
}

export const serverText = (config: unknown) => ExtensionsStore.canonical(config)

/**
 * The hash an MCP item shows the window. The definition holds secrets, and a plain hash of text with a short secret in it is
 * something to guess against offline, so it is keyed with a value that exists only in this process (a scan the window shows
 * and the `apply` it sends meet in the same process, or the item is skipped as changed and the screen scans again).
 */
const SALT = randomBytes(16)

/** The short digest the card shows for a server Molly would keep (its keyed fingerprints, not a value). Not shown when the key cannot be made. */
function serverDigest(config: ClaudeSources.McpServer["config"]): string | undefined {
  try {
    return ExtensionDigest.short(ExtensionDigest.mcpDigest(config as Mcp.ServerConfig).digest)
  } catch {
    return undefined
  }
}
const keyed = (text: string) => createHmac("sha256", SALT).update(text).digest("hex").slice(0, 16)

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
      preview: [maskImportCommand(config.command).text, ...(names.length > 0 ? [`env: ${names.join(", ")} (values hidden)`] : [])].join("\n"),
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
    // What is compared with Molly's copy is the file it would write; what the window sends back is the Claude file, so a model
    // that was connected in between does not make the item "changed after the list was shown".
    const hash = ClaudeSources.hash("agent", rendered)
    const sourceHash = ClaudeSources.hash("agent-source", id, agent.raw)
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
      ...(agent.tools ? ["A tool list does not limit MCP tools: an MCP server's tools stay as they are."] : []),
      ...(existing.otherAgents.has(id) ? [`A built-in agent has this name: it stays, and this one comes in as ${id}-claude.`] : []),
      ...(agent.ignored.length > 0 ? [`Not carried over: ${agent.ignored.join(", ")}.`] : []),
    ]
    out.push({
      item: {
        key,
        kind: "agent",
        name: id,
        source: agent.source,
        hash: sourceHash,
        digest: ExtensionDigest.short(ExtensionDigest.treeDigest([{ path: `${id}.md`, bytes: rendered }]).digest),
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
        digest: ExtensionDigest.short(ExtensionDigest.treeDigest(skill.files).digest),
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
    const folderProblem = project ? projectFolderProblem(project) : undefined
    const blocked = isProject
      ? folderProblem !== undefined
        ? folderProblem
        : hasSecrets(server)
          ? "It carries a secret, or something that looks like one (an environment value, a header, credentials or a key in the command or the URL), and a project's file is part of the repository."
          : undefined
      : undefined
    const digest = isProject || blocked ? undefined : serverDigest(server.config)
    out.push({
      item: {
        key,
        kind: "mcp",
        name: server.name,
        source: server.source,
        hash: keyed(serverText(server.config)),
        ...(digest ? { digest } : {}),
        preview: view.preview,
        size: Buffer.byteLength(serverText(server.config)),
        notes: [
          ...server.notes,
          ...(server.config.type === "local" && server.config.command.length > 1 ? ["Arguments are shown except those that look like secrets (NAME=value, tokens, credentials in a URL): read the rest before you import."] : []),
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

  return markCollisions(out)
}

/**
 * Two items that would land on the same agent id, skill id or global server name (the same server in Claude Code and Claude
 * Desktop, a skill of the user's and of a plugin) cannot both be imported as new: the second would silently take the
 * first one's place. The later one is shown as a conflict with the first, so it needs "replace" or "keep both".
 */
function markCollisions(planned: Planned[]): Planned[] {
  const first = new Map<string, Planned["item"]>()
  return planned.map((entry) => {
    const { item } = entry
    if (item.blocked !== undefined || item.project) return entry
    const target = `${item.kind}:${item.kind === "skill" ? (item.key.split(":").at(-1) ?? item.key) : item.name}`
    const earlier = first.get(target)
    if (!earlier) {
      first.set(target, item)
      return entry
    }
    return {
      ...entry,
      item: {
        ...item,
        conflict: item.conflict === "none" ? "exists" : item.conflict,
        notes: [...item.notes, `Has the same name as ${earlier.source}: importing both needs "replace" or "keep both".`],
      },
    }
  })
}

function isDirectory(directory: string) {
  try {
    return lstatSync(directory).isDirectory()
  } catch {
    return false
  }
}

const HIDDEN = "\u2022\u2022\u2022"
const SECRET_FLAG = /(token|key|password|passwd|secret|auth|credential)/i
/** A flag whose next word is a value that may be a secret: an environment value or a header. */
const VALUE_FLAGS = /^(?:-e|--env|--env-var|-H|--header|--headers|--header-env)$/i
const CREDENTIAL = /:\/\/[^/\s@]+@|\b(?:Bearer|Basic|Token)\s+\S|^(?:ghp|gho|ghs|github_pat|sk|pk|xox[abpr]|AKIA|AIza)[-_A-Za-z0-9]{8,}/i
/** A long word of letters and digits that is not a path or a plain word: it looks like a key. */
const KEYLIKE = /^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9_\-+/=.]{24,}$/

/** Whether a word of a command line could be a secret, whatever flag it follows. */
function secretWord(word: string): boolean {
  if (CREDENTIAL.test(word)) return true
  const assignment = /^(?:--?[A-Za-z][\w-]*)?([A-Za-z_][\w.-]*)=(.*)$/.exec(word)
  if (assignment && assignment[2] !== "") return true
  return KEYLIKE.test(word) && !word.includes("/node_modules/")
}

/**
 * A command line as the import screen shows it: the program, and every argument that could be a secret hidden: the value of
 * `NAME=value` in any position, the word after `-e`, `--env`, `-H` or `--header`, a credential in a URL, `Bearer …`, a word that
 * looks like a key. What is not hidden is a plain word or a path. `hidden` counts what was.
 */
export function maskImportCommand(words: readonly string[]): { readonly text: string; readonly hidden: number } {
  const out: string[] = []
  let hidden = 0
  let after = false
  for (const [index, word] of words.entries()) {
    if (after) {
      out.push(HIDDEN)
      hidden++
      after = false
      continue
    }
    const named = /^((?:--?[A-Za-z][\w-]*)?[A-Za-z_][\w.-]*)=(.*)$/.exec(word)
    if (named && named[2] !== "") {
      out.push(`${named[1]}=${HIDDEN}`)
      hidden++
      continue
    }
    if (index === 0) {
      out.push(word)
      continue
    }
    if (VALUE_FLAGS.test(word) || (/^-{1,2}[^=\s]+$/.test(word) && SECRET_FLAG.test(word))) {
      out.push(word)
      after = true
      continue
    }
    if (secretWord(word)) {
      out.push(HIDDEN)
      hidden++
      continue
    }
    out.push(word)
  }
  return { text: out.join(" "), hidden }
}

/** A path segment of a URL that looks like a key (`/s/9f8a…`). */
const KEYLIKE_SEGMENT = /^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9_-]{20,}$/

/** Whether a server definition holds a value that must not be written into a repository file. */
export function hasSecrets(server: ClaudeSources.McpServer): boolean {
  const config = server.config
  if (config.type === "local") {
    if (Object.keys(config.environment ?? {}).length > 0) return true
    return config.command.slice(1).some((word) => word.includes("=") || word.includes("://") || secretWord(word)) || maskImportCommand(config.command).hidden > 0
  }
  if (Object.keys(config.headers ?? {}).length > 0 || config.oauth?.client_secret !== undefined) return true
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@|[?#]/i.test(config.url)) return true
  try {
    return new URL(config.url).pathname.split("/").some((segment) => KEYLIKE_SEGMENT.test(segment))
  } catch {
    return true
  }
}

// --- writes ----------------------------------------------------------------------------------------------------------

export function writeInstructions(text: string, mode: "write" | "append"): void {
  const file = MollyHome.instructions()
  // What was there is kept beside it before it is replaced or added to.
  const before = ClaudeSources.readRegular(file, ClaudeSources.MAX_TEXT * 4)
  if (before.kind === "text") writeFileAtomic(`${file}.bak`, before.text)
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
    const mcp = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>).mcp : undefined
    const pick = (table: unknown) =>
      typeof table === "object" && table !== null && Object.hasOwn(table, name) ? (table as Record<string, unknown>)[name] : undefined
    // `mcp.servers.<name>` is the form Molly writes; `mcp.<name>` is the older one it still reads.
    const server = pick((mcp as Record<string, unknown> | undefined)?.servers) ?? pick(mcp)
    return server === undefined ? undefined : serverText(server)
  } catch {
    return undefined
  }
}

/** The real path of something that may not exist yet: the path itself then. */
const real = (target: string) => {
  try {
    return realpathSync(target)
  } catch {
    return target
  }
}

/** Whether a project's folder is one the import may write a file in: a real folder, not Molly's own data, not the home folder or above it. */
export function projectFolderProblem(directory: string): string | undefined {
  if (!path.isAbsolute(directory)) return "The project's folder is not an absolute path."
  let folder: string
  try {
    if (!lstatSync(directory).isDirectory()) return "The project's folder is not there."
    folder = realpathSync(directory)
  } catch {
    return "The project's folder is not there."
  }
  const data = real(MollyHome.dir())
  const home = real(os.homedir())
  const within = (inner: string, outer: string) => inner === outer || inner.startsWith(outer + path.sep)
  if (within(folder, data) || within(data, folder)) return "The project's folder is Molly's own data folder."
  if (within(home, folder)) return "The project's folder is the home folder, or a folder that holds it."
  return undefined
}

/** One server added to (or replaced in) a project's config file; the rest of the file, comments included, is left as it was. */
export function writeProjectServer(directory: string, name: string, config: ClaudeSources.McpServer["config"]): string {
  const problem = projectFolderProblem(directory)
  if (problem) throw new Error(problem)
  const found = projectFile(directory)
  if ("refused" in found) throw new Error(found.refused)
  const edits = modify(found.text, ["mcp", "servers", name], JSON.parse(JSON.stringify(config)) as unknown, { formattingOptions: { tabSize: 2, insertSpaces: true } })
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

// --- applying a choice -------------------------------------------------------------------------------------------------

/** `<name>-claude`, then `-claude-2`, … the first that is free. */
function freeName(name: string, taken: (candidate: string) => boolean): string {
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? `${name}-claude` : `${name}-claude-${n}`
    if (!taken(candidate)) return candidate
  }
  return `${name}-claude-${Date.now()}`
}

export type Applied =
  | { readonly done: MollyClaudeImport.Report["imported"][number]; readonly touched?: "agents" | "skills" | "servers" }
  | { readonly left: MollyClaudeImport.Report["skipped"][number] }

/**
 * One ticked item: checks it against the fresh plan (it is still there, not blocked, the hash is the one the screen showed,
 * a conflict has a decision), writes it, and notes it in `record` (the caller saves the record once). It never throws: a
 * write that fails is "It could not be written." (a failed write names a path, and the message of one that failed on a
 * file that holds a secret should never go anywhere).
 */
export function applyChoice(planned: ReadonlyMap<string, Planned>, choice: MollyClaudeImport.Choice, record: Record<string, Recorded>, now: number): Applied {
  const entry = planned.get(choice.key)
  const left = (reason: string): Applied => ({
    left: { key: choice.key, kind: entry?.item.kind ?? "instructions", name: entry?.item.name ?? choice.key, reason },
  })
  if (!entry) return left("It is not in Claude's files any more.")
  const item = entry.item
  if (item.blocked) return left(item.blocked)
  if (item.hash !== choice.hash) return left("It changed in Claude's files after the list was shown. Scan again.")
  if (item.conflict === "same") {
    record[item.key] = { kind: item.kind, name: item.name, hash: item.hash, importedAt: record[item.key]?.importedAt ?? now, into: record[item.key]?.into ?? "already in Molly" }
    return left("Molly already has an identical copy.")
  }
  // A built-in agent (a role of the team, or one from a config file) is never replaced by an import: the rules that keep a
  // read-only role read-only are Molly's, and a file of Claude's must not take them over. It comes in beside it.
  if (item.kind === "agent" && item.conflict === "builtin" && choice.action === "replace")
    return left(`A built-in agent called ${item.name} is not replaced. Choose keep both: this one is imported as ${item.name}-claude.`)
  const exists = item.conflict === "exists" || item.conflict === "builtin" || item.conflict === "changed"
  if (exists && choice.action === "import") return left("Molly already has one with that name. Choose replace or keep both.")
  const action: MollyClaudeImport.Action = exists ? choice.action : "import"

  try {
    const write = entry.write
    let into = ""
    let touched: "agents" | "skills" | "servers" | undefined
    // Set when the approval below did not go through because the content cannot be pinned: the card says so.
    let held: "link" | "path" | "keyUnavailable" | undefined
    const approved = (kind: "agent" | "skill" | "mcp", id: string) => {
      if (!ExtensionDigest.approve(kind, id, "import", item.source).ok) held = ExtensionDigest.heldReason(kind, id)
    }
    const notes: string[] = [...item.notes.filter((note) => !note.startsWith("Goes into"))]
    if (write.kind === "instructions") {
      writeInstructions(write.text, action === "keep-both" ? "append" : "write")
      into = "global instructions"
    } else if (write.kind === "agent") {
      const taken = new Set(readStoredAgents().map((agent) => agent.id))
      const id = action === "keep-both" ? freeName(write.id, (name) => taken.has(name)) : write.id
      writeAgentFile(id, renderAgent(write.agent, id, write.mapping))
      // The user confirmed this card: what was just written is what they approved.
      approved("agent", id)
      into = `agent ${id}`
      touched = "agents"
    } else if (write.kind === "skill") {
      const taken = readStoredSkills()
      const id = action === "keep-both" ? freeName(write.skill.id, (name) => taken.has(name)) : write.skill.id
      writeSkillFolder(id, write.skill.files)
      approved("skill", id)
      into = `skill ${id}`
      touched = "skills"
    } else if (write.server.project) {
      const project = write.server.project
      const name = action === "keep-both" ? freeName(write.server.name, (candidate) => readProjectServer(project, candidate) !== undefined) : write.server.name
      writeProjectServer(project, name, write.server.config)
      into = `the config of ${ClaudeSources.label(project)}`
      notes.push("Molly asks you to approve it the first time that project opens.")
    } else {
      const store = ExtensionsStore.readMcp()
      const name = action === "keep-both" ? freeName(write.server.name, (candidate) => Object.hasOwn(store.servers, candidate)) : write.server.name
      ExtensionsStore.writeMcp({
        kept: store.kept,
        servers: { ...store.servers, [name]: write.server.config as never },
        off: store.off.filter((entryName) => entryName !== name),
      })
      approved("mcp", name)
      into = `server ${name}`
      touched = "servers"
    }
    // A copy kept beside the original is a new thing: the original's key keeps meaning the original (it stays "exists", or
    // "changed", and is not mistaken for this copy).
    if (action !== "keep-both") record[item.key] = { kind: item.kind, name: item.name, hash: item.hash, importedAt: now, into }
    return {
      done: { key: item.key, kind: item.kind, name: item.name, action, into, notes, ...(held ? { held } : {}) },
      ...(touched ? { touched } : {}),
    }
  } catch {
    return left("It could not be written.")
  }
}

// --- reading both sides --------------------------------------------------------------------------------------------------

export const ALL_KINDS = ["instructions", "agent", "skill", "mcp"] as const satisfies readonly MollyClaudeImport.Kind[]

/** The asked sources of the Claude setup, read now; a source that is not asked for is not opened. */
export function readCandidates(
  only: ReadonlySet<MollyClaudeImport.Kind>,
  home: string,
): { readonly found: Candidates; readonly problems: MollyClaudeImport.Problem[] } {
  const problems: MollyClaudeImport.Problem[] = []
  const instructions = only.has("instructions") ? ClaudeSources.readInstructions(home) : undefined
  const agents = only.has("agent") ? ClaudeSources.readAgents(home) : undefined
  const skills = only.has("skill") ? ClaudeSources.readSkills(home) : undefined
  const servers = only.has("mcp") ? ClaudeSources.readMcp(home) : undefined
  for (const source of [instructions, agents, skills, servers]) if (source) problems.push(...source.problems)
  return {
    found: {
      ...(instructions?.item ? { instructions: instructions.item } : {}),
      agents: agents?.items ?? [],
      skills: skills?.items ?? [],
      ...(servers ? { mcp: servers } : {}),
    },
    problems,
  }
}

/**
 * What Molly has now, from its own folder, plus what the running registries add: the ids of every agent and skill that are
 * there and the names of every server that is defined (the ones not in `$MOLLY_HOME` are "built in" or the user's config).
 */
export function readExisting(live: { readonly agents: readonly string[]; readonly skills: readonly string[]; readonly servers: readonly string[] }): Existing {
  const stored = new Map(readStoredAgents().map((agent) => [agent.id, agent.text] as const))
  const storedSkills = readStoredSkills()
  const store = ExtensionsStore.readMcp()
  const file = ClaudeSources.readRegular(MollyHome.instructions(), ClaudeSources.MAX_TEXT * 4)
  return {
    ...(file.kind === "text" ? { instructions: file.text } : {}),
    agents: stored,
    otherAgents: new Set(live.agents.filter((id) => !stored.has(id))),
    skills: storedSkills,
    otherSkills: new Set(live.skills.filter((id) => !storedSkills.has(id))),
    servers: new Map(Object.entries(store.servers).map(([name, server]) => [name, serverText(JSON.parse(JSON.stringify(server)))] as const)),
    otherServers: new Set(live.servers.filter((name) => !Object.hasOwn(store.servers, name))),
    projectServer: readProjectServer,
    record: readRecord(),
  }
}

/** Leftovers of a skill that was being written when the server stopped: `.<id>.<pid>.new` and `.old` in the skills folder. */
export function cleanTemporarySkills(): number {
  const root = MollyHome.skills()
  let removed = 0
  let names: string[] = []
  try {
    names = readdirSync(root)
  } catch {
    return 0
  }
  for (const name of names) {
    if (!/^\..+\.\d+\.(new|old)$/.test(name)) continue
    try {
      rmSync(path.join(root, name), { recursive: true, force: true })
      removed++
    } catch {
      // left for the next start
    }
  }
  return removed
}
