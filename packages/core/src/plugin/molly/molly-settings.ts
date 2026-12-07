export * as MollySettings from "./molly-settings.js"

import { createHash } from "node:crypto"
import path from "node:path"
import type { MollyExtensions } from "@opencode/schema/molly-extensions"
import { Predicate, Schema } from "effect"
import { SkillFile } from "../../config/plugin/skill-file.js"
import { ClaudeSources } from "./claude-import-sources.js"
import { ExtensionsStore } from "./extensions-store.js"

/**
 * `molly_settings`: the agent's view of Molly's own settings (`$MOLLY_HOME`), and the way it proposes a change to them.
 *
 * Molly's settings are not in `.opencode`; they are the files of `$MOLLY_HOME` that Settings writes, and agents cannot write
 * there (the sandbox keeps every command out, and the settings RPC is closed to agent processes). This tool runs inside
 * the server, so it does not open either door. It only reads, or it puts a proposal in front of the person:
 *
 * - `show` reads: the MCP servers (names of environment variables and headers, never a value), the skills, the roles, what
 *   is switched off, whether the global `AGENTS.md` exists. No question.
 * - `propose` checks the change, shows it on a card in the session (the exact text, or the server's command), and waits.
 *   Nothing is written by the answer to that card: the window's Apply button calls the settings RPC
 *   (`molly.extensions.settingsApply`) with the proposal's id and the hash of what the card showed, the same RPC Settings
 *   uses, and that call writes through the same store code. A plain "allow" from anything else (an automatic approver, an
 *   old client) leaves the proposal unapplied.
 *
 * This module is the part without services: the input, the checks, the card and its hash. `extensions.ts` registers the tool
 * and applies.
 */

export const NAME = "molly_settings"
/** The permission action of a proposal. It is not one a permission mode answers (see the sandbox's `ANSWERABLE`). */
export const ACTION = "molly.settings"

/** The most text a card shows: a skill, a role or the global instructions larger than this is refused, never cut. */
export const MAX_CONTENT = 64 * 1024

// --- input --------------------------------------------------------------------------------------------------------

const Id = Schema.String.annotate({ description: "Letters, digits, `.`, `_` and `-`; up to 64." })

const StdioServer = Schema.Struct({
  type: Schema.Literal("stdio"),
  command: Schema.String.annotate({ description: "The program to run." }),
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  env: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.String).annotate({
      description:
        "Environment variables to set. Give a value only when it is not a secret. Leave a secret empty: the person types it on the card. A value that looks like a secret is dropped and asked for too. On a server that is there, a variable you do not list keeps its value.",
    }),
  ),
  remove: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({ description: "Names of environment variables to delete from a server that is there." }),
  ),
})

const HttpServer = Schema.Struct({
  type: Schema.Literal("http"),
  url: Schema.String.annotate({ description: "The server's address, without a token in it." }),
  headers: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description: "Header names to set, names only: the person types every value on the card. On a server that is there, a header you do not list keeps its value.",
    }),
  ),
  remove: Schema.optionalKey(Schema.Array(Schema.String).annotate({ description: "Names of headers to delete from a server that is there." })),
})

export const OUT_OF_SCOPE = {
  permission_mode: "The permission mode is chosen by the person: the mode menu under the message box, and Settings > Safety for the default.",
  sandbox: "The sandbox is set by the person in Settings > Safety (and Settings > Developer).",
  provider_key: "Provider keys and sign-ins are added by the person in Settings > Providers.",
  project_mcp_trust: "A project's own MCP servers are approved by the person in Settings > Extensions.",
  memory: "Memory is managed by the person in the Memory panel.",
  team_models: "The models of the team's roles are set by the person in Settings > Team.",
} as const
export type OutOfScope = keyof typeof OUT_OF_SCOPE

export const Change = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("mcp_save"), name: Id, server: Schema.Union([StdioServer, HttpServer]) }),
  Schema.Struct({ kind: Schema.Literal("mcp_remove"), name: Id }),
  Schema.Struct({ kind: Schema.Literal("mcp_enable"), name: Id, enabled: Schema.Boolean }),
  Schema.Struct({ kind: Schema.Literal("skill_enable"), id: Id, enabled: Schema.Boolean }),
  Schema.Struct({ kind: Schema.Literal("plugin_enable"), id: Schema.String, enabled: Schema.Boolean }),
  Schema.Struct({
    kind: Schema.Literal("skill_save"),
    id: Id,
    content: Schema.String.annotate({ description: "The whole SKILL.md, with `name` and `description` in its front matter." }),
  }),
  Schema.Struct({
    kind: Schema.Literal("agent_save"),
    id: Id,
    content: Schema.String.annotate({ description: "The whole agents/<id>.md: front matter (description, model) and the prompt." }),
  }),
  Schema.Struct({
    kind: Schema.Literal("instructions_save"),
    content: Schema.String.annotate({ description: "The whole new global AGENTS.md." }),
  }),
  Schema.Struct({
    kind: Schema.Literal("other"),
    topic: Schema.Literals(Object.keys(OUT_OF_SCOPE) as [OutOfScope, ...OutOfScope[]]),
  }),
]).annotate({ identifier: "MollySettings.Change" })
export type Change = typeof Change.Type

export const Input = Schema.Struct({
  action: Schema.Literals(["show", "propose"]).annotate({
    description: "`show` lists Molly's own settings. `propose` puts one change on a card for the person to apply or reject.",
  }),
  change: Schema.optionalKey(Change),
})
export type Input = typeof Input.Type

export const Output = Schema.Struct({ text: Schema.String })

export const description = [
  "Molly's own settings: the global MCP servers, skills, roles (agents/<id>.md), the global AGENTS.md, and what is switched off.",
  "They live in Molly's home folder, not in `.opencode`, and you cannot write them with file or shell tools.",
  "`show` lists them (never a secret value). `propose` puts one change on a card in this window: the person applies or rejects it, and only they can.",
  "Secrets are never yours to supply: leave an MCP environment value empty and list header names only, and the person types the values on the card.",
  "When you change a server that is there, list only what changes: a value you do not list keeps what it has, and one is deleted only when you name it in `remove`.",
  "Not here (propose kind `other` says where): the permission mode, the sandbox, provider keys, a project's MCP approval, memory, the team's models.",
].join("\n")

// --- secrets ------------------------------------------------------------------------------------------------------

const SECRET_NAME = /(token|key|password|passwd|secret|auth|credential|cookie|session|private|signature)/i
const SECRET_PREFIX = /^(sk-|sk_|pk_|rk_|ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|glpat-|xox[abposr]-|AKIA|ASIA|AIza|ya29\.|npm_|hf_|Bearer\s|Basic\s|eyJ)/

/**
 * Whether a value (with the name it is under, when it has one) is to be treated as a secret: the name says so, or the
 * value has the shape of a key (a known prefix, credentials in a URL, a long run of letters and digits). It errs towards
 * "secret": a value it takes for one is asked for on the card, never stored from the model.
 */
export function looksSecret(name: string | undefined, value: string): boolean {
  if (name !== undefined && SECRET_NAME.test(name)) return true
  const text = value.trim()
  if (text === "") return false
  if (SECRET_PREFIX.test(text)) return true
  // A credential inside one word: `Authorization: Bearer …`, `API_TOKEN=…`, `token abc…`.
  if (/\b(bearer|basic|token)\s+\S{6,}/i.test(text)) return true
  const pair = /^([A-Za-z_][\w-]*)\s*[:=]\s*\S/.exec(text)
  if (pair && SECRET_NAME.test(pair[1]!)) return true
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(text)) return true
  const pathLike = /^[~./]/.test(text) || /^[a-z][a-z0-9+.-]*:\/\//i.test(text)
  if (!pathLike && text.length >= 20 && /^[A-Za-z0-9_\-+=/.]+$/.test(text) && /[A-Za-z]/.test(text) && /\d/.test(text)) return true
  return text.length >= 32 && /^[A-Fa-f0-9]+$/.test(text)
}

const MASK = "•••"

/** A command line with every word that looks like a secret hidden, on top of what the page hides. */
function maskWords(words: readonly string[]): string {
  return ExtensionsStore.maskedCommand(words.map((word) => (looksSecret(undefined, word) ? MASK : word))).text
}

/** An address without credentials, query, and any path segment that looks like a key (`/s/<key>/sse`). */
function maskUrl(value: string): string {
  const text = ExtensionsStore.redactUrl(value)
  try {
    const url = new URL(text)
    const segments = url.pathname.split("/").map((segment) => {
      let plain = segment
      try {
        plain = decodeURIComponent(segment)
      } catch {}
      return looksSecret(undefined, plain) ? MASK : segment
    })
    return `${url.origin}${segments.join("/")}`
  } catch {
    return text
  }
}

/**
 * A server of the user's own as the tool and a card may show it: the command or the address, with whatever looks like a
 * secret hidden. Stricter than the page (which shows the user their own command): this text goes to the model.
 */
export function safeTarget(config: ExtensionsStore.McpStore["servers"][string]): string {
  return config.type === "local" ? maskWords(config.command) : maskUrl(config.url)
}

/**
 * Characters a card cannot show: format characters (zero-width, direction marks, tag characters) and controls other than
 * a tab or a line break. Text that carries one is refused, so what the person reads is what is written.
 */
const HIDDEN = /[\p{Cf}\u{E0000}-\u{E007F}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u

export const hasHidden = (text: string) => HIDDEN.test(text)

const HIDDEN_REFUSAL =
  "The change has characters a card cannot show (zero-width, direction or tag marks, control characters). Remove them, so the person sees everything that would be written."

// --- what the tool sees -------------------------------------------------------------------------------------------

/** Molly's settings as they are now: what a proposal is checked against. Read by the plugin, from the same rows Settings shows. */
export interface World {
  readonly mcp: readonly MollyExtensions.McpRow[]
  /** The user's own servers, with their values: read on the server only, never put on a card or in a reply. */
  readonly store: ExtensionsStore.McpStore
  readonly skills: readonly MollyExtensions.SkillRow[]
  /** The skill folders of `$MOLLY_HOME/skills`, by id. */
  readonly ownSkills: ReadonlySet<string>
  /** Every agent Molly has now, by id. */
  readonly agents: readonly string[]
  /** The files of `$MOLLY_HOME/agents`, by id, with their text. */
  readonly ownAgents: ReadonlyMap<string, string>
  /** The team's roles: never replaced by a file. */
  readonly roles: ReadonlySet<string>
  readonly instructions?: string
  /** Why the global AGENTS.md is there but could not be read (a link, too large): it is then not proposed over. */
  readonly instructionsRefused?: string
  /**
   * The name a skill folder or a role file has on disk when one matches `id` ignoring letter case (the disk may not tell
   * them apart), whether or not it could be read; nothing when there is none.
   */
  readonly onDisk: (kind: "skill" | "agent", id: string) => string | undefined
  /** `kind:id` of the skills, agents and servers of `$MOLLY_HOME`, with their state against what the user approved. */
  readonly integrity: ReadonlyMap<string, { readonly state: MollyExtensions.IntegrityState; readonly digest: string }>
  readonly plugins: readonly string[]
  readonly pluginsOff: readonly string[]
  readonly pluginsLocked: readonly string[]
  /** A server name a config file or the project defines (the page does not shadow those). */
  readonly definedElsewhere: (name: string) => boolean
  /** The files of a skill folder of `$MOLLY_HOME/skills`, for an edit that keeps the others. */
  readonly skillFiles: (id: string) => ReturnType<typeof ClaudeSources.readSkillFolder>
}

// --- show ---------------------------------------------------------------------------------------------------------

export function show(world: World): string {
  const lines: string[] = ["Molly's own settings (Settings > Extensions). Values of environment variables and headers are never shown."]
  lines.push("", "MCP servers:")
  if (world.mcp.length === 0) lines.push("- none")
  for (const row of world.mcp) {
    const own = Object.hasOwn(world.store.servers, row.name) ? world.store.servers[row.name] : undefined
    // The row's target is the page's (it hides `--token …`); the model gets the stricter one.
    const target = own && row.editable ? safeTarget(own) : row.transport === "stdio" ? maskWords(row.target.split(" ")) : maskUrl(row.target)
    const parts = [`${row.name} (${row.transport}, ${row.scope}, ${row.state}${row.switchedOff ? ", switched off" : ""})`, target]
    if (row.envNames.length) parts.push(`env: ${row.envNames.join(", ")}`)
    if (row.headerNames.length) parts.push(`headers: ${row.headerNames.join(", ")}`)
    if (row.editable) parts.push("yours: can be changed with propose")
    lines.push(`- ${parts.join("; ")}`)
  }
  lines.push("", "Skills:")
  const skills = world.skills.filter((row) => row.wins)
  if (skills.length === 0) lines.push("- none")
  for (const row of skills)
    lines.push(`- ${row.id} (${row.scope}${row.enabled ? "" : ", switched off"}${world.ownSkills.has(row.id) ? ", in Molly's folder" : ""})`)
  lines.push("", "Roles and agents:")
  for (const id of [...world.agents].sort()) lines.push(`- ${id}${world.roles.has(id) ? " (a team role, set in Settings > Team)" : world.ownAgents.has(id) ? " (agents/" + id + ".md)" : ""}`)
  lines.push("", `Plugins switched off: ${world.pluginsOff.length ? world.pluginsOff.join(", ") : "none"}`)
  const held = [...world.integrity].filter(([, entry]) => entry.state !== "approved").map(([key, entry]) => `${key} (${entry.state})`)
  if (held.length) lines.push(`Waiting for review in Settings > Extensions: ${held.join(", ")}`)
  lines.push(
    `Global AGENTS.md: ${world.instructionsRefused ? `there, but not read (${world.instructionsRefused})` : world.instructions === undefined ? "none" : `${Buffer.byteLength(world.instructions)} bytes`}`,
  )
  return lines.join("\n")
}

// --- propose ------------------------------------------------------------------------------------------------------

export type Field = MollyExtensions.SettingsField

/** What applying writes, once the person filled in the card. */
export type Apply =
  | {
      readonly op: "mcp_save"
      readonly name: string
      readonly server: MollyExtensions.McpInput
      readonly fields: readonly Field[]
      /** Stored values the change does not mention: copied over as they are. */
      readonly kept: readonly string[]
    }
  | { readonly op: "mcp_remove"; readonly name: string }
  | { readonly op: "mcp_enable" | "skill_enable" | "plugin_enable"; readonly id: string; readonly enabled: boolean }
  | { readonly op: "skill_save"; readonly id: string; readonly files: readonly ClaudeSources.SkillFile[] }
  | { readonly op: "agent_save"; readonly id: string; readonly text: string }
  | { readonly op: "instructions_save"; readonly text: string }

export type Planned = { readonly card: MollyExtensions.SettingsCardBody; readonly apply: Apply } | { readonly refused: string }

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

const refuse = (refused: string): Planned => ({ refused })

const integrityOf = (world: World, kind: MollyExtensions.IntegrityKind, id: string) => world.integrity.get(`${kind}:${id}`)

/** An item of `$MOLLY_HOME` that is not the content the person approved is reviewed on its own card first, never edited over. */
function waiting(world: World, kind: MollyExtensions.IntegrityKind, id: string): string | undefined {
  const entry = integrityOf(world, kind, id)
  if (entry && entry.state !== "approved")
    return `${id} is not the content you approved before (${entry.state}). The person reviews it in Settings > Extensions first.`
  return undefined
}

const textSize = (text: string) => Buffer.byteLength(text)

/** Every string of a change, keys of its maps included. */
const texts = (value: object): string[] =>
  Object.entries(value).flatMap(([key, item]) => [
    key,
    // `Predicate.isObject` is false for an array, so arrays (args, headers) are walked on their own.
    ...(Predicate.isString(item) ? [item] : Array.isArray(item) || Predicate.isObject(item) ? texts(item) : []),
  ])

/** A record's own entry: a name such as `constructor` is not one of its entries. */
const entry = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(record, key) ? record[key] : undefined)

/** Checks a change against Molly's settings as they are, and builds the card that shows it. Pure: it writes nothing. */
export function plan(change: Change, world: World): Planned {
  if (texts(change).some(hasHidden)) return refuse(HIDDEN_REFUSAL)
  switch (change.kind) {
    case "other":
      return refuse(`Not something molly_settings changes. ${OUT_OF_SCOPE[change.topic]}`)
    case "mcp_save":
      return planServer(change.name, change.server, world)
    case "mcp_remove": {
      if (!ExtensionsStore.NAME.test(change.name)) return refuse("A server name has letters, digits, - and _ (up to 64).")
      const config = entry(world.store.servers, change.name)
      if (!config) return refuse(`"${change.name}" is not one of the servers Molly's settings hold, so it is not removed here. A server from a config file is edited in that file.`)
      return {
        card: { change: "mcp_remove", subject: change.name, creates: false, server: { ...serverView(config, []), target: safeTarget(config) } },
        apply: { op: "mcp_remove", name: change.name },
      }
    }
    case "mcp_enable": {
      const row = world.mcp.find((item) => item.name === change.name)
      if (!row) return refuse(`There is no server called "${change.name}".`)
      if (row.switchedOff === !change.enabled) return refuse(`"${change.name}" is already ${change.enabled ? "on" : "off"}.`)
      return { card: { change: "mcp_enable", subject: row.name, creates: false, enabled: change.enabled }, apply: { op: "mcp_enable", id: row.name, enabled: change.enabled } }
    }
    case "skill_enable": {
      const row = world.skills.find((item) => item.id === change.id && item.wins)
      if (!row) return refuse(`There is no skill called "${change.id}".`)
      if (row.enabled === change.enabled) return refuse(`"${change.id}" is already ${change.enabled ? "on" : "off"}.`)
      return { card: { change: "skill_enable", subject: row.id, creates: false, enabled: change.enabled }, apply: { op: "skill_enable", id: row.id, enabled: change.enabled } }
    }
    case "plugin_enable": {
      if (world.pluginsLocked.includes(change.id)) return refuse("This plugin keeps safety rules in force, or runs Settings, and cannot be switched off.")
      const known = new Set([...world.plugins, ...world.pluginsOff])
      if (!known.has(change.id)) return refuse(`There is no plugin called "${change.id}".`)
      const off = world.pluginsOff.includes(change.id)
      if (off === !change.enabled) return refuse(`"${change.id}" is already ${change.enabled ? "on" : "off"}.`)
      return { card: { change: "plugin_enable", subject: change.id, creates: false, enabled: change.enabled }, apply: { op: "plugin_enable", id: change.id, enabled: change.enabled } }
    }
    case "skill_save":
      return planSkill(change.id, change.content, world)
    case "agent_save":
      return planAgent(change.id, change.content, world)
    case "instructions_save": {
      if (world.instructionsRefused)
        return refuse(`The global AGENTS.md is there but is not read (${world.instructionsRefused}), so it is not written over. The person edits it by hand.`)
      if (textSize(change.content) > MAX_CONTENT) return refuse(`The text is larger than ${MAX_CONTENT / 1024} KB. A card shows all of it, so it is not proposed.`)
      if (change.content === (world.instructions ?? "")) return refuse("The global AGENTS.md already says exactly this.")
      return {
        card: { change: "instructions_save", subject: "AGENTS.md", creates: world.instructions === undefined, before: world.instructions ?? "", after: change.content },
        apply: { op: "instructions_save", text: change.content },
      }
    }
  }
}

function planServer(name: string, server: Extract<Change, { kind: "mcp_save" }>["server"], world: World): Planned {
  if (!ExtensionsStore.NAME.test(name)) return refuse("A server name has letters, digits, - and _ (up to 64).")
  const existing = entry(world.store.servers, name)
  if (!existing && world.definedElsewhere(name)) return refuse(`"${name}" is defined in a config file or by the project. Pick another name, or edit that file.`)
  if (existing) {
    const held = waiting(world, "mcp", name)
    if (held) return refuse(held)
  }
  const stored = existing ? Object.keys((existing.type === "local" ? existing.environment : existing.headers) ?? {}) : []
  const remove = [...new Set(server.remove ?? [])]
  const unknown = remove.find((key) => !stored.includes(key))
  if (unknown !== undefined)
    return refuse(existing ? `"${unknown}" is not set on the server ${name}, so there is nothing to delete.` : "A new server has no values to delete.")

  /**
   * The card and what applying keeps. A value the change does not mention stays, and one is deleted only by name, so an
   * edit never drops a token the card did not show. A stored value stays only for the same server, though: the same
   * transport and the same command or address. Nothing is carried to a new host or a new program, and the card lists
   * every name that is not.
   */
  const finish = (config: ExtensionsStore.McpStore["servers"][string], mentioned: readonly string[], fields: readonly Field[], shown: Readonly<Record<string, string>>) => {
    const both = remove.find((key) => mentioned.includes(key))
    if (both !== undefined) return { refused: `"${both}" is both set and deleted. Name it in one place.` }
    const same = existing !== undefined && existing.type === config.type && ExtensionsStore.approvalTarget(existing) === ExtensionsStore.approvalTarget(config)
    const carried = new Set(same ? stored : [])
    const kept = stored.filter((key) => carried.has(key) && !mentioned.includes(key) && !remove.includes(key))
    const removed = stored.filter((key) => !mentioned.includes(key) && !kept.includes(key))
    const view = serverView(config, fields.map((field) => ({ ...field, keep: carried.has(field.name) })), shown)
    let body: MollyExtensions.SettingsServer = view
    if (existing) body = { ...body, previousTarget: safeTarget(existing) }
    if (kept.length > 0) body = { ...body, kept }
    if (removed.length > 0) body = { ...body, removed }

    return { card: { change: "mcp_save" as const, subject: name, creates: !existing, server: body }, fields: view.fields, kept }
  }

  if (server.type === "stdio") {
    const words = [server.command, ...(server.args ?? [])]
    // A secret belongs in an environment variable, where it is typed on the card and never shown again.
    if (ExtensionsStore.maskedCommand(words).hidden > 0 || words.some((word) => looksSecret(undefined, word)))
      return refuse("An argument looks like a secret. Put it in an environment variable and leave its value empty: the person types it on the card.")
    const env: Record<string, string> = {}
    const asked: Field[] = []
    for (const [key, value] of Object.entries(server.env ?? {})) {
      if (value === "" || looksSecret(key, value)) asked.push({ name: key, kind: "env", keep: false })
      else env[key] = value
    }
    const input: MollyExtensions.McpInput = { type: "stdio", command: server.command, args: [...(server.args ?? [])], env }
    // The same check Settings runs; the card's fields are filled with a stand-in so their names are checked too.
    const made = ExtensionsStore.fromInput({ ...input, env: { ...env, ...Object.fromEntries(asked.map((field) => [field.name, "x"])) } })
    if ("problem" in made) return refuse(made.problem)
    const shown = finish(made.config, Object.keys(server.env ?? {}), asked, env)
    if (shown.refused !== undefined) return refuse(shown.refused)
    return { card: shown.card, apply: { op: "mcp_save", name, server: input, fields: shown.fields, kept: shown.kept } }
  }

  let url: URL
  try {
    url = new URL(server.url.trim())
  } catch {
    return refuse("The address is not a valid URL.")
  }
  if (url.username || url.password || url.search || url.hash || url.pathname.split("/").some((segment) => looksSecret(undefined, segment)))
    return refuse("The address carries what looks like a secret (a password, a query, a key in the path). Put the token in a header: list its name and the person types the value on the card.")
  const headers = [...new Set(server.headers ?? [])]
  const asked: Field[] = headers.map((header) => ({ name: header, kind: "header", keep: false }))
  const input: MollyExtensions.McpInput = { type: "http", url: url.toString(), headers: {} }
  const made = ExtensionsStore.fromInput({ ...input, headers: Object.fromEntries(asked.map((field) => [field.name, "x"])) })
  if ("problem" in made) return refuse(made.problem)
  const shown = finish(made.config, headers, asked, {})
  if (shown.refused !== undefined) return refuse(shown.refused)
  return { card: shown.card, apply: { op: "mcp_save", name, server: input, fields: shown.fields, kept: shown.kept } }
}

/**
 * A server as a card shows it: the whole command the model proposed (checked for secrets above; the person decides about
 * it), the values that are not secret, and the fields to fill.
 */
function serverView(config: ExtensionsStore.McpStore["servers"][string], fields: readonly Field[], shown: Readonly<Record<string, string>> = {}): MollyExtensions.SettingsServer {
  return {
    transport: config.type === "remote" ? "http" : "stdio",
    target: ExtensionsStore.approvalTarget(config),
    values: Object.entries(shown).map(([name, value]) => ({ name, value })),
    fields: [...fields],
  }
}

function planSkill(id: string, content: string, world: World): Planned {
  if (!ID.test(id)) return refuse("A skill id has letters, digits, ., _ and - (up to 64), and starts with a letter or digit.")
  if (textSize(content) > MAX_CONTENT) return refuse(`SKILL.md is larger than ${MAX_CONTENT / 1024} KB. A card shows all of it, so it is not proposed.`)
  const own = world.ownSkills.has(id)
  if (!own && world.skills.some((row) => row.id.toLowerCase() === id.toLowerCase()))
    return refuse(`A skill called "${id}" comes from elsewhere (built in, a config file or a project). Pick another id.`)
  const disk = world.onDisk("skill", id)
  if (disk !== undefined && disk !== id) return refuse(`Molly's folder has a skill "${disk}", which differs from "${id}" only in letter case. Use "${disk}" or another id.`)
  if (!own && disk !== undefined) return refuse(`skills/${id} is there but cannot be read as a skill, so it is not written over. The person checks it in Settings > Extensions.`)
  const root = "/molly-skills"
  const parsed = SkillFile.parse(root, path.join(root, id, "SKILL.md"), content)
  if (parsed._tag !== "Parsed") return refuse("SKILL.md does not read as a skill: it needs front matter with a name and a description.")
  if (!parsed.skill.description) return refuse("SKILL.md needs a description in its front matter.")
  const bytes = new TextEncoder().encode(content)
  if (!own) {
    return {
      card: { change: "skill_save", subject: id, creates: true, before: "", after: content },
      apply: { op: "skill_save", id, files: [{ path: "SKILL.md", bytes }] },
    }
  }
  const held = waiting(world, "skill", id)
  if (held) return refuse(held)
  const folder = world.skillFiles(id)
  if ("refused" in folder) return refuse(`The skill's folder cannot be read whole: ${folder.refused}`)
  if (folder.left.length > 0) return refuse("The skill's folder has files that cannot be carried over. The person edits it by hand.")
  const current = folder.files.find((file) => file.path === "SKILL.md")
  const before = current ? new TextDecoder().decode(current.bytes) : ""
  if (before === content) return refuse("SKILL.md already says exactly this.")
  // The other files stay as they are: the content the person approved before, unchanged.
  const files = [...folder.files.filter((file) => file.path !== "SKILL.md"), { path: "SKILL.md", bytes }]
  return { card: { change: "skill_save", subject: id, creates: false, before, after: content }, apply: { op: "skill_save", id, files } }
}

function planAgent(id: string, content: string, world: World): Planned {
  if (!ClaudeSources.AGENT_NAME.test(id)) return refuse("A role id has letters, digits, ., _ and - (up to 64), and starts with a letter or digit.")
  if ([...world.roles].some((role) => role.toLowerCase() === id.toLowerCase())) return refuse(`"${id}" is a role of the team. Its rules are Molly's, and its model is set in Settings > Team; it is not replaced by a file.`)
  const own = world.ownAgents.get(id)
  if (own === undefined && world.agents.some((agent) => agent.toLowerCase() === id.toLowerCase()))
    return refuse(`An agent called "${id}" is built in or comes from a config file. Pick another id.`)
  const disk = world.onDisk("agent", id)
  if (disk !== undefined && disk !== id) return refuse(`Molly's folder has a role "${disk}", which differs from "${id}" only in letter case. Use "${disk}" or another id.`)
  if (own === undefined && disk !== undefined) return refuse(`agents/${id}.md is there but cannot be read, so it is not written over. The person checks it by hand.`)
  if (textSize(content) > MAX_CONTENT) return refuse(`The file is larger than ${MAX_CONTENT / 1024} KB. A card shows all of it, so it is not proposed.`)
  const markdown = ClaudeSources.parseMarkdown(content)
  if (!markdown || typeof markdown.data.description !== "string") return refuse("The file needs front matter with a description, then the prompt.")
  if (own !== undefined) {
    const held = waiting(world, "agent", id)
    if (held) return refuse(held)
    if (own === content) return refuse(`agents/${id}.md already says exactly this.`)
  }
  return { card: { change: "agent_save", subject: id, creates: own === undefined, before: own ?? "", after: content }, apply: { op: "agent_save", id, text: content } }
}

/**
 * The hash a card carries: of what it shows, and of what is there now (the approved digest of the item, or the text it
 * replaces). Applying checks it again, so a file changed after the card was shown is not overwritten.
 */
export function hash(card: MollyExtensions.SettingsCardBody, world: World): string {
  const base =
    card.change === "mcp_save" || card.change === "mcp_remove"
      ? integrityOf(world, "mcp", card.subject)?.digest ?? (world.store.servers[card.subject] ? "unpinned" : "none")
      : card.change === "skill_save"
        ? integrityOf(world, "skill", card.subject)?.digest ?? "none"
        : card.change === "agent_save"
          ? integrityOf(world, "agent", card.subject)?.digest ?? "none"
          : ""
  return createHash("sha256").update(JSON.stringify({ card, base })).digest("hex")
}

/**
 * The server to save: what the model proposed, with the values the person typed on the card. A field left empty keeps the
 * value the server had (when it had one); it is never read back to be shown. The stored values the change did not mention
 * (`kept`, which the card listed by name) are copied over. Values the person did not type are not invented.
 */
export function withValues(
  server: MollyExtensions.McpInput,
  fields: readonly Field[],
  typed: Readonly<Record<string, string>>,
  previous: ExtensionsStore.McpStore["servers"][string] | undefined,
  kept: readonly string[] = [],
): MollyExtensions.McpInput {
  const old: Record<string, string> = previous ? { ...(previous.type === "local" ? previous.environment : previous.headers) } : {}
  const values: Record<string, string> = {}
  for (const key of kept) if (Object.hasOwn(old, key)) values[key] = old[key]!
  for (const field of fields) {
    const value = typed[field.name] ?? ""
    if (value !== "") values[field.name] = value
    else if (field.keep && old[field.name] !== undefined) values[field.name] = old[field.name]!
  }
  return server.type === "stdio" ? { ...server, env: { ...server.env, ...values } } : { ...server, headers: { ...server.headers, ...values } }
}
