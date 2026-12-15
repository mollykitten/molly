import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { configFile, isPermissionMode, load as loadConfig, merge, MODES, resolve, type Mode, type PermissionMode } from "./config.js"

/**
 * Reading and writing the user's own `$MOLLY_HOME/sandbox/config.json` for the settings page.
 *
 * The engine re-reads that file on every command, so nothing here touches the engine. Writes go to the RAW file, never
 * to a merged `Config`: `merge()` adds the defaults, and a default written into the user's file would stop following the
 * built-in table. Fields this module does not know are kept exactly as they are.
 */

/** The agent a person talks to (`build` while it is selectable). */
export const BRAIN_AGENTS: readonly string[] = ["molly", "build"]
/** The built-in subagent roles. Every other agent is an executor and follows the top-level `mode`. */
export const ROLE_AGENTS: readonly string[] = [
  "scout",
  "researcher",
  "implementer",
  "verifier",
  "code-reviewer",
  "advisor",
  "general",
  "explore",
]

export type AgentClass = "brain" | "roles" | "executors"

export interface Patch {
  /** The permission mode a session starts in (`permissions.defaultMode`). */
  readonly defaultMode?: PermissionMode
  /** Advanced: run commands with no sandbox at all (`true` pins everyone to `off`; `false` takes every `off` away). */
  readonly sandboxOff?: boolean
  /** The person's consent to run commands where there is no sandbox backend; `false` takes it out of the file. */
  readonly runWithoutBackend?: boolean
  readonly mode?: Mode
  readonly network?: boolean
  readonly keychain?: boolean
  readonly grayCases?: boolean
  readonly class?: { readonly name: AgentClass; readonly mode?: Mode; readonly network?: boolean }
}

/** The patch cannot be applied: the file is unreadable, or a value does not make sense. The message is for the user. */
export class InvalidPatch extends Error {
  override readonly name = "InvalidPatch"
}

type Doc = Record<string, unknown>

const isRecord = (value: unknown): value is Doc => typeof value === "object" && value !== null && !Array.isArray(value)

export type Raw =
  | { readonly ok: true; readonly exists: boolean; readonly doc: Doc }
  | { readonly ok: false; readonly reason: string }

/** The user's file as written, without defaults. A missing file is an empty document; a damaged one is an error. */
export function readRaw(file: string): Raw {
  let text: string
  try {
    text = readFileSync(file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ok: true, exists: false, doc: {} }
    return { ok: false, reason: `${file} cannot be read (${(error as NodeJS.ErrnoException).code ?? "error"}).` }
  }
  try {
    const parsed: unknown = JSON.parse(text)
    if (!isRecord(parsed)) return { ok: false, reason: `${file} is not a JSON object.` }
    return { ok: true, exists: true, doc: parsed }
  } catch {
    return { ok: false, reason: `${file} is not valid JSON. Fix or remove it; molly will not overwrite it.` }
  }
}

/**
 * Writes the file through a temporary one and a rename, so a reader never sees half of it. The file is private (0600) and
 * so is its directory (0700): it holds the rules that keep agents out of the user's credentials.
 */
export function writeFileAtomic(file: string, text: string): void {
  const directory = path.dirname(file)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  try {
    chmodSync(directory, 0o700)
  } catch {
    // not ours to change
  }
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    const descriptor = openSync(temporary, "wx", 0o600)
    try {
      writeSync(descriptor, text)
      fsyncSync(descriptor)
    } finally {
      closeSync(descriptor)
    }
    renameSync(temporary, file)
    chmodSync(file, 0o600)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}

export const render = (doc: Doc) => JSON.stringify(doc, null, 2) + "\n"

const RANK: Record<Mode, number> = { off: 0, ask: 1, on: 2 }
const loosest = (modes: readonly Mode[]): Mode => modes.reduce((a, b) => (RANK[b] < RANK[a] ? b : a))

/** The mode and network each agent runs with, as the engine resolves them from this document. */
function effective(doc: Doc, agent: string) {
  const { mode, network } = resolve(merge(doc), agent, "/")
  return { mode, network }
}

/** `agents.<id>`, made into an object when it is missing (or was not one, which the engine ignores anyway). */
function agentEntry(doc: Doc, id: string): Doc {
  if (doc.agents !== undefined && !isRecord(doc.agents)) throw new InvalidPatch('"agents" in the sandbox file is not an object.')
  const agents = (doc.agents ??= {}) as Doc
  const entry = agents[id]
  if (isRecord(entry)) return entry
  return (agents[id] = {})
}

/**
 * The document with the patch applied; the input is not changed.
 *
 * A top-level `mode` in the user's file beats the built-in per-agent table, so writing one would silently change the
 * brain and the roles. Whenever it is written they are pinned first, to the modes they have now (or to the new one when
 * the patch is about them), in `agents.<id>.mode`.
 */
export function applyPatch(input: Doc, patch: Patch): Doc {
  const doc = structuredClone(input)
  const agents = [...BRAIN_AGENTS, ...ROLE_AGENTS]
  const wanted = new Map<string, Mode>(agents.map((id) => [id, effective(input, id).mode]))
  const touched = new Set<string>()
  let topLevelMode = false

  const setMode = (ids: readonly string[], mode: Mode) => {
    for (const id of ids) {
      wanted.set(id, mode)
      touched.add(id)
    }
  }
  const check = (mode: Mode) => {
    if (!MODES.includes(mode)) throw new InvalidPatch(`"${String(mode)}" is not a sandbox mode.`)
  }

  if (patch.defaultMode !== undefined) {
    if (!isPermissionMode(patch.defaultMode)) throw new InvalidPatch(`"${String(patch.defaultMode)}" is not a permission mode.`)
    if (doc.permissions !== undefined && !isRecord(doc.permissions)) throw new InvalidPatch('"permissions" in the sandbox file is not an object.')
    doc.permissions = { ...((doc.permissions as Doc | undefined) ?? {}), defaultMode: patch.defaultMode }
  }
  if (patch.sandboxOff === false) clearOff(doc)
  if (patch.sandboxOff === true) patch = { ...patch, mode: "off" }

  if (patch.mode !== undefined) {
    check(patch.mode)
    doc.mode = patch.mode
    topLevelMode = true
    setMode(agents, patch.mode)
  }
  if (patch.network !== undefined) doc.network = patch.network
  if (patch.keychain !== undefined) doc.allowKeychain = patch.keychain
  if (patch.runWithoutBackend === true) doc.runWithoutBackend = true
  if (patch.runWithoutBackend === false) delete doc.runWithoutBackend
  if (patch.grayCases !== undefined) applyGrayCases(doc, patch.grayCases)

  if (patch.class) {
    const { name, mode, network } = patch.class
    const ids = name === "brain" ? BRAIN_AGENTS : name === "roles" ? ROLE_AGENTS : undefined
    if (mode !== undefined) {
      check(mode)
      if (ids) setMode(ids, mode)
      else {
        doc.mode = mode
        topLevelMode = true
      }
    }
    if (network !== undefined) {
      if (ids) for (const id of ids) agentEntry(doc, id).network = network
      else {
        // Top-level `network` reaches every agent without its own `agents.<id>.network`, the brain and the roles
        // included, so they are pinned at what they have now first (the class patch must not touch the others).
        for (const id of agents) {
          const entry = agentEntry(doc, id)
          if (typeof entry.network !== "boolean") entry.network = effective(input, id).network
        }
        doc.network = network
      }
    }
  }

  for (const id of agents) if (topLevelMode || touched.has(id)) agentEntry(doc, id).mode = wanted.get(id)
  return doc
}

/** Takes every `off` out of the file (the top-level one and the per-agent ones), so the built-in modes apply again. */
function clearOff(doc: Doc) {
  if (doc.mode === "off") delete doc.mode
  if (!isRecord(doc.agents)) return
  for (const [id, entry] of Object.entries(doc.agents)) {
    if (!isRecord(entry) || entry.mode !== "off") continue
    delete entry.mode
    if (Object.keys(entry).length === 0) delete (doc.agents as Doc)[id]
  }
  if (Object.keys(doc.agents).length === 0) delete doc.agents
}

/**
 * "Gray cases" is the classifier model: a command the rules have no opinion on goes to `classifier.model`. There is no
 * separate flag in the file (`classifier.enabled` switches off the soft rules too), so on means "a model is set and the
 * classifier is enabled". Turning it on cannot choose a model, so it needs one already; off removes the model.
 */
function applyGrayCases(doc: Doc, on: boolean) {
  if (doc.classifier !== undefined && !isRecord(doc.classifier)) throw new InvalidPatch('"classifier" in the sandbox file is not an object.')
  const classifier = (doc.classifier ?? {}) as Doc
  if (on) {
    const model = classifier.model
    if (typeof model !== "string" || !model.includes("/"))
      throw new InvalidPatch('Set "classifier.model" ("provider/model") in the sandbox file first: gray cases need a model to ask.')
    if (classifier.enabled === false) classifier.enabled = true
    doc.classifier = classifier
    return
  }
  delete classifier.model
  if (Object.keys(classifier).length === 0) delete doc.classifier
  else doc.classifier = classifier
}

/** Reads, patches and atomically writes the user's file. Throws `InvalidPatch` and writes nothing when it cannot. */
export function update(patch: Patch, env: Record<string, string | undefined> = process.env, home?: string): void {
  const file = configFile(env, home)
  const raw = readRaw(file)
  if (!raw.ok) throw new InvalidPatch(raw.reason)
  writeFileAtomic(file, render(applyPatch(raw.doc, patch)))
}

export interface ClassView {
  readonly class: AgentClass
  readonly agents: readonly string[]
  readonly mode: Mode
  readonly network: boolean
}

export interface View {
  /** The permission mode a new session starts in. */
  readonly defaultMode: PermissionMode
  /** True when any agent runs with no sandbox (`off`): the advanced setting in Developer. */
  readonly sandboxOff: boolean
  /** Whether commands may run unwrapped where there is no backend. Means nothing where there is one. */
  readonly runWithoutBackend: boolean
  readonly mode: Mode
  readonly network: boolean
  readonly keychain: boolean
  readonly writable: readonly string[]
  readonly neverReadable: readonly string[]
  readonly classes: readonly ClassView[]
  readonly prodHosts: readonly string[]
  readonly grayCases: boolean
  readonly file: string
}

/** `/Users/me/x` as `~/x`, for showing; anything outside the home directory is left alone. */
export function tilde(input: string, home: string = os.homedir()): string {
  if (input === home) return "~"
  return input.startsWith(home + path.sep) ? `~${input.slice(home.length)}` : input
}

/**
 * What the sandbox does for this user, resolved exactly as the engine does it (`load` fails closed on a damaged file).
 * A class with agents on different settings shows the loosest one, so the page never claims more protection than an
 * agent in it has.
 */
export function view(env: Record<string, string | undefined> = process.env, home?: string): View {
  const config = loadConfig(env, home)
  const user = os.homedir()
  const unique = (items: readonly string[]) => [...new Set(items.map((item) => tilde(item, user)))]
  const resolved = (ids: readonly string[]) => ids.map((id) => resolve(config, id, "/"))
  const klass = (name: AgentClass, ids: readonly string[]): ClassView => {
    // Executors are every agent not listed above: they follow the top-level values.
    const items = ids.length === 0 ? [resolve(config, undefined, "/")] : resolved(ids)
    return { class: name, agents: ids, mode: loosest(items.map((item) => item.mode)), network: items.some((item) => item.network) }
  }
  const classes = [klass("brain", BRAIN_AGENTS), klass("roles", ROLE_AGENTS), klass("executors", [])]
  return {
    defaultMode: config.defaultPermissionMode,
    sandboxOff: classes.some((item) => item.mode === "off"),
    runWithoutBackend: config.runWithoutBackend,
    mode: config.mode,
    network: config.network,
    keychain: config.allowKeychain,
    writable: unique([...config.caches, ...config.writable]),
    neverReadable: unique(config.denyRead),
    classes,
    prodHosts: config.classifier.prodHosts,
    grayCases: config.classifier.enabled && config.classifier.model !== undefined,
    file: tilde(configFile(env, home), user),
  }
}
