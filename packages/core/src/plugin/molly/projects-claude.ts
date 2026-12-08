export * as ClaudePresets from "./projects-claude.js"

import { lstatSync, readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { protectedPlace } from "@molly/plugin-sandbox/session-folders"
import { MollyProjects } from "@opencode/schema/molly-projects"
import { ProjectsConfig } from "./projects-config.js"

/**
 * Importing session presets from Claude Desktop. It reads exactly two files, and only when the user asks (`presets` and
 * `import` of the RPC): `ccd-session-presets.json` in Claude's and in Claude-Home's Application Support folder. Nothing
 * else of Claude's is opened: no settings, no credentials, no keychain. A preset is read tolerantly (any field may be
 * missing); one that cannot become project settings is reported with the reason instead of failing the rest.
 */

export const FILE_NAME = "ccd-session-presets.json"

/** The provider the Claude Agent models are listed under; Claude's `modelId` is a model of it. */
export const PROVIDER_ID = "claude-agent"

/** Larger than any real presets file. */
const MAX_FILE = 4 * 1024 * 1024

export type SourceName = "claude" | "claude-home"

export interface Source {
  readonly source: SourceName
  readonly file: string
}

/** The two places, in the order they are read. Nothing else is ever opened. */
export function sources(home = os.homedir()): ReadonlyArray<Source> {
  const support = path.join(home, "Library", "Application Support")
  return [
    { source: "claude", file: path.join(support, "Claude", FILE_NAME) },
    { source: "claude-home", file: path.join(support, "Claude-Home", FILE_NAME) },
  ]
}

export interface Parsed {
  /** `<source>:<id>`, or `<source>:#<position>` for a preset with no id. */
  readonly key: string
  readonly name: string
  readonly createdAt?: number
  readonly lastUsedAt?: number
  readonly cwd: string
  readonly additionalFolders: ReadonlyArray<string>
  readonly folderSettings: Readonly<Record<string, MollyProjects.FolderSettings>>
  readonly modelId?: string
  readonly effort?: string
  readonly worktree: boolean
  readonly branch?: string
  /** The Claude account (the `byAccount` key) that holds the preset; absent in the older flat shape. */
  readonly account?: string
}

export interface Unusable {
  readonly key: string
  readonly name: string
  readonly reason: string
}

export interface Found {
  readonly presets: ReadonlyArray<Parsed>
  readonly unusable: ReadonlyArray<Unusable>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined

/** A time as Claude may have written it: milliseconds, or a date string. */
function time(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string") {
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? undefined : parsed
  }
  return undefined
}

/** Where a preset was found: its file, and the account of `byAccount` it sits under (none in the flat shape). */
interface Origin {
  readonly source: SourceName
  readonly account?: string
  /** The account's `builtIns.local.settings`: what a preset with no `settings` of its own runs with. */
  readonly localSettings?: Record<string, unknown>
}

/** One preset's fields. `home` expands the `~` Claude may have written in a path. */
function parsePreset(raw: unknown, origin: Origin, position: number, home: string): { preset: Parsed } | { unusable: Unusable } {
  const { source, account } = origin
  const prefix = account === undefined ? source : `${source}:${account}`
  const fallback = `preset #${position + 1}`
  if (!isRecord(raw)) return { unusable: { key: `${prefix}:#${position}`, name: fallback, reason: "It is not an object." } }

  const id = typeof raw.id === "string" || typeof raw.id === "number" ? String(raw.id) : undefined
  const key = `${prefix}:${id ?? `#${position}`}`
  const name = text(raw.name) ?? fallback
  const unusable = (reason: string) => ({ unusable: { key, name, reason } })

  const target = raw.target
  if (!isRecord(target)) return unusable("It has no target.")
  if (target.kind !== undefined && target.kind !== "local")
    return unusable(`It runs on "${String(target.kind)}", and only local presets can be imported.`)

  const written = text(target.cwd)
  if (!written) return unusable("It has no folder (cwd).")
  const cwd = ProjectsConfig.absolutePath(written, home)
  if (!cwd) return unusable(`Its folder "${written}" is not an absolute path.`)

  const additionalFolders: string[] = []
  if (Array.isArray(target.additionalFolders)) {
    for (const item of target.additionalFolders) {
      const entry = text(item)
      if (!entry) continue
      const folder = ProjectsConfig.absolutePath(entry, home)
      if (!folder) return unusable(`Its additional folder "${entry}" is not an absolute path.`)
      additionalFolders.push(folder)
    }
  }

  const folderSettings: Record<string, MollyProjects.FolderSettings> = {}
  if (isRecord(target.folderSettings)) {
    for (const [folderText, value] of Object.entries(target.folderSettings)) {
      const folder = ProjectsConfig.absolutePath(folderText, home)
      if (!folder || !isRecord(value)) continue
      const branch = text(value.branch)
      folderSettings[folder] = {
        ...(typeof value.worktree === "boolean" ? { worktree: value.worktree } : {}),
        ...(branch ? { branch } : {}),
      }
    }
  }

  const settings = isRecord(raw.settings) ? raw.settings : (origin.localSettings ?? {})
  const modelId = text(settings.modelId)
  const effort = text(settings.effort)
  const branch = text(settings.branch)
  const createdAt = time(raw.createdAt)
  const lastUsedAt = time(raw.lastUsedAt)

  return {
    preset: {
      key,
      name,
      ...(createdAt === undefined ? {} : { createdAt }),
      ...(lastUsedAt === undefined ? {} : { lastUsedAt }),
      cwd,
      additionalFolders,
      folderSettings,
      ...(modelId ? { modelId } : {}),
      ...(effort ? { effort } : {}),
      worktree: settings.worktree === true,
      ...(branch ? { branch } : {}),
      ...(account === undefined ? {} : { account }),
    },
  }
}

/**
 * The presets in one file's text. Claude Desktop writes `{ byAccount: { <account>: { presets: [...], builtIns: { local:
 * { settings } } } } }`; the older flat shapes (an array, or `{ presets: [...] }`) are read too. The accounts of one file
 * are merged. A text that is none of these is one unusable entry.
 */
export function parseFile(content: string, source: SourceName, file: string, home = os.homedir()): Found {
  let raw: unknown
  try {
    raw = JSON.parse(content)
  } catch (error) {
    return {
      presets: [],
      unusable: [{ key: source, name: file, reason: `It is not valid JSON (${error instanceof Error ? error.message : String(error)}).` }],
    }
  }

  const lists: Array<{ origin: Origin; items: ReadonlyArray<unknown> }> = []
  if (Array.isArray(raw)) lists.push({ origin: { source }, items: raw })
  else if (isRecord(raw) && Array.isArray(raw.presets)) lists.push({ origin: { source }, items: raw.presets })
  else if (isRecord(raw) && isRecord(raw.byAccount)) {
    for (const [account, entry] of Object.entries(raw.byAccount)) {
      if (!isRecord(entry) || !Array.isArray(entry.presets)) continue
      const local = isRecord(entry.builtIns) && isRecord(entry.builtIns.local) ? entry.builtIns.local : undefined
      lists.push({
        origin: { source, account, ...(local && isRecord(local.settings) ? { localSettings: local.settings } : {}) },
        items: entry.presets,
      })
    }
  } else return { presets: [], unusable: [{ key: source, name: file, reason: "It holds no list of presets." }] }

  const presets: Parsed[] = []
  const unusable: Unusable[] = []
  for (const { origin, items } of lists) {
    for (const [position, item] of items.entries()) {
      const parsed = parsePreset(item, origin, position, home)
      if ("preset" in parsed) presets.push(parsed.preset)
      else unusable.push(parsed.unusable)
    }
  }
  return { presets, unusable }
}

/** Everything in a preset that makes it the same one, apart from where it was found and its times. */
function contentOf(preset: Parsed) {
  return JSON.stringify([
    preset.cwd,
    preset.name.toLowerCase(),
    preset.additionalFolders,
    Object.entries(preset.folderSettings).toSorted(([a], [b]) => a.localeCompare(b)),
    preset.modelId ?? null,
    preset.effort ?? null,
    preset.worktree,
    preset.branch ?? null,
  ])
}

/** A file's text, `undefined` when there is none. Anything that is not a regular file of a sane size is refused. */
export function readFile(file: string): string | undefined {
  let info
  try {
    // Not followed: a link in Claude's folder is not a file molly was asked to read, and a parse error quotes the text.
    info = lstatSync(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw error
  }
  if (!info.isFile() || info.size > MAX_FILE) throw new Error("It is not a regular file under 4 MB.")
  return readFileSync(file, "utf8")
}

/**
 * The presets of both files (disk, those two paths). A file that is not there adds nothing; one that cannot be read or is
 * not JSON adds an unusable entry named after it. `readText` is a parameter so a test can see which files were asked for,
 * and `only` limits the read to some of the two (an import opens just the files its keys name).
 */
export function read(
  home = os.homedir(),
  readText: (file: string) => string | undefined = readFile,
  only?: ReadonlySet<SourceName>,
): Found {
  const presets: Parsed[] = []
  const unusable: Unusable[] = []
  const seen = new Map<string, Parsed>()

  for (const { source, file } of sources(home)) {
    if (only && !only.has(source)) continue
    let content: string | undefined
    try {
      content = readText(file)
    } catch (error) {
      unusable.push({ key: source, name: file, reason: error instanceof Error ? error.message : String(error) })
      continue
    }
    if (content === undefined) continue

    const found = parseFile(content, source, file, home)
    for (const preset of found.presets) {
      const same = `${preset.cwd}\0${preset.name.toLowerCase()}`
      const first = seen.get(same)
      if (!first) {
        seen.set(same, preset)
        presets.push(preset)
        continue
      }
      // The same preset is often in Claude and in Claude-Home (and under two accounts): listed once, when everything in it
      // is the same. Two accounts may each keep their own "API" for one folder, so those stay two rows (the list names the
      // account). In every other case a second preset of the same name and folder is not the same preset, and is said to be
      // left out instead of silently dropped.
      if (contentOf(first) === contentOf(preset)) continue
      if (first.account !== undefined && preset.account !== undefined && first.account !== preset.account) {
        presets.push(preset)
        continue
      }
      unusable.push({
        key: preset.key,
        name: preset.name,
        reason: `Another preset with this name and folder is listed (${first.key}), and this one differs from it in its folders, model, effort or worktree; only the first can be imported.`,
      })
    }
    unusable.push(...found.unusable)
  }

  return { presets, unusable }
}

/** The files a list of keys names (`claude:<id>`, `claude-home:<id>`); a key of no known source names none. */
export function sourcesOf(keys: ReadonlyArray<string>): ReadonlySet<SourceName> {
  const names = new Set<SourceName>()
  for (const key of keys) {
    const source = key.slice(0, Math.max(key.indexOf(":"), 0))
    if (source === "claude" || source === "claude-home") names.add(source)
  }
  return names
}

/** Whether a model is in the catalog; the import maps a model only when it is. */
export type KnownModel = (model: { readonly providerID: string; readonly id: string }) => boolean

/** The families Claude Agent lists as aliases, which stay valid when a version is not listed by its own ID. */
const FAMILIES = ["opus", "sonnet", "haiku", "fable"] as const

/** The catalog the import asks. `variants` gives a model's effort levels, when it can. */
export type Catalog = KnownModel & {
  readonly variants?: (model: { readonly providerID: string; readonly id: string }) => ReadonlyArray<string> | undefined
}

export interface Mapped {
  readonly model?: { readonly providerID: string; readonly id: string }
  /** What the user should know about how the model was mapped (or why it was not). */
  readonly note?: string
}

/**
 * Claude's `modelId` as a Claude Agent model:
 * - the same ID when the catalog has it (a `[1m]` suffix is kept when the catalog has the ID with it);
 * - else, for a family name alone (`opus`) the alias, and for an ID with a version (`claude-opus-4-1`) the alias of its
 *   family with a note that says so;
 * - `[1m]` (the 1M-context form) is never dropped without saying so;
 * - a name that is not a model of these families (`opusplan`, which is a mode of Claude Code) has no equivalent: none, with a note.
 */
export function mapModel(modelId: string, knownModel: KnownModel): Mapped {
  const lower = modelId.toLowerCase()
  const long = lower.endsWith("[1m]")
  const bare = lower.replace(/\[1m\]$/, "")
  const ref = (id: string) => ({ providerID: PROVIDER_ID, id })

  if (knownModel(ref(lower))) return { model: ref(lower) }

  const versioned = /^claude-(opus|sonnet|haiku|fable)\b/.exec(bare)
  const family = (FAMILIES as ReadonlyArray<string>).includes(bare) ? bare : versioned?.[1]
  if (!family) return { note: `Model "${modelId}" has no equivalent in Claude Agent, so the project gets no model.` }

  const dropped = long ? " The 1M-context form ([1m]) is not kept: Molly picks the context from the model." : ""
  if (bare !== family && knownModel(ref(bare))) return { model: ref(bare), note: dropped ? `Model mapped to ${bare} (was ${modelId}).${dropped}` : undefined }
  if (!knownModel(ref(family))) return { note: `Model "${modelId}" is not in the Claude Agent catalog, so the project gets no model.` }

  // A bare family name is an alias already; a versioned ID that is not listed becomes the alias, and the row says so.
  return bare === family && !long
    ? { model: ref(family) }
    : { model: ref(family), note: `Model mapped to alias ${family} (was ${modelId}).${dropped}` }
}

const EFFORTS = ["low", "medium", "high", "xhigh", "max"]

/** Claude's `effort` as a level of the model: itself, else the nearest the model has (the lower on a tie), else none, with a note. */
export function mapEffort(effort: string, levels: ReadonlyArray<string> | undefined): { variant?: string; note?: string } {
  if (levels === undefined || levels.includes(effort)) return { variant: effort }
  if (levels.length === 0) return { note: `Effort "${effort}" is not kept: the model has no effort levels.` }

  const at = EFFORTS.indexOf(effort)
  const known = levels.filter((level) => EFFORTS.includes(level))
  if (at === -1 || known.length === 0) return { note: `Effort "${effort}" is not a level of the model, so it is not kept.` }

  const nearest = known.toSorted((a, b) => Math.abs(EFFORTS.indexOf(a) - at) - Math.abs(EFFORTS.indexOf(b) - at) || EFFORTS.indexOf(a) - EFFORTS.indexOf(b))[0]!
  return { variant: nearest, note: `Effort ${effort} mapped to ${nearest}: the model has no ${effort}.` }
}

/** The project a preset's folder belongs to: its id and main folder. Nothing when the folder is not on this machine. */
export interface Place {
  readonly id: string
  readonly canonical: string
}

export type Locate = (cwd: string) => Place | undefined

interface Drafted {
  readonly settings: ProjectsConfig.Settings
  readonly notes: ReadonlyArray<string>
}

function draft(preset: Parsed, main: string, knownModel: Catalog): Drafted {
  // Claude may keep settings for a folder it no longer lists; they have nothing to apply to, so they are left behind. The
  // preset's own folder stands for the project's main folder only when it is that folder.
  const folders = new Set([main, ...preset.additionalFolders])
  const folderSettings = Object.fromEntries(Object.entries(preset.folderSettings).filter(([folder]) => folders.has(folder)))
  const mapped = preset.modelId ? mapModel(preset.modelId, knownModel) : {}
  const notes: string[] = mapped.note ? [mapped.note] : []
  let variant: string | undefined
  if (preset.effort) {
    const effort = mapEffort(preset.effort, mapped.model ? knownModel.variants?.(mapped.model) : undefined)
    variant = effort.variant
    if (effort.note) notes.push(effort.note)
  }
  return {
    settings: {
      additionalFolders: preset.additionalFolders,
      folderSettings,
      worktree: preset.worktree,
      ...(preset.branch ? { branch: preset.branch } : {}),
      ...(mapped.model ? { model: mapped.model } : {}),
      ...(variant ? { variant } : {}),
    },
    notes,
  }
}

/** What a preset would be saved as for a project whose main folder is `main`: Claude's `modelId` is a Claude Agent model (see `mapModel`), `effort` a variant of it (`mapEffort`). */
export function draftOf(preset: Parsed, main: string, knownModel: Catalog): ProjectsConfig.Settings {
  return draft(preset, main, knownModel).settings
}

/** Why the main folder cannot be imported, by the rule the sandbox applies to extra folders (`~/.ssh`, system folders, ...). */
function closedCwd(preset: Parsed, context: ProjectsConfig.Context) {
  const closed = protectedPlace(preset.cwd, { home: context.home, data: context.mollyHome, env: context.env })
  return closed ? `"${preset.cwd}" ${closed}, so a session cannot work there.` : undefined
}

/** Why a preset cannot become its project's settings as it is, or what it becomes. */
function check(preset: Parsed, context: ProjectsConfig.Context, knownModel: Catalog, locate: Locate) {
  const closed = closedCwd(preset, context)
  if (closed) return { ok: false as const, message: closed }
  const place = locate(preset.cwd)
  if (!place) return { ok: false as const, message: `"${preset.cwd}" is not a folder on this machine.` }
  const drafted = draft(preset, place.canonical, knownModel)
  const checked = ProjectsConfig.validate(drafted.settings, place.canonical, context)
  return checked.ok ? { ok: true as const, place, settings: checked.value, notes: drafted.notes } : { ok: false as const, message: checked.message, notes: drafted.notes }
}

/** The import dialog's rows. `problem` is what would stop the preset from importing as it is; `replaces` that its project has settings already. */
export function rows(found: Found, file: ProjectsConfig.File, context: ProjectsConfig.Context, knownModel: Catalog, locate: Locate): MollyProjects.Presets {
  // An account is named in the list only when there is more than one to tell apart.
  const several = new Set(found.presets.flatMap((preset) => (preset.account === undefined ? [] : [preset.account]))).size > 1

  return {
    presets: found.presets.map((preset): MollyProjects.Preset => {
      const checked = check(preset, context, knownModel, locate)
      const place = locate(preset.cwd)
      const notes = checked.notes ?? []
      return {
        key: preset.key,
        name: preset.name,
        cwd: preset.cwd,
        additionalFolders: preset.additionalFolders,
        worktree: preset.worktree,
        exists: context.probe.isDirectory(preset.cwd),
        ...(place && file.projects[place.id] !== undefined ? { replaces: true } : {}),
        ...(several && preset.account !== undefined ? { account: preset.account.slice(0, 8) } : {}),
        ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
        ...(checked.ok ? {} : { problem: checked.message }),
      }
    }),
    skipped: found.unusable.map(({ name, reason }) => ({ name, reason })),
  }
}

export interface Imported {
  readonly file: ProjectsConfig.File
  /** The settings each project got, with the name of the preset they came from. */
  readonly imported: ReadonlyArray<{ readonly projectID: string; readonly name: string; readonly settings: ProjectsConfig.Settings }>
  readonly skipped: ReadonlyArray<Unusable>
}

/**
 * The chosen presets (`keys`) as the settings of their projects in `file`, replacing what those projects had. A key that is
 * unknown, a preset that could not be read, one that breaks a rule (a folder that is gone, a worktree where there is no
 * repository), and a second preset for a project another chosen preset already went to are `skipped` with the reason; the
 * others are imported all the same.
 */
export function importPresets(
  keys: ReadonlyArray<string>,
  found: Found,
  file: ProjectsConfig.File,
  context: ProjectsConfig.Context,
  knownModel: Catalog,
  locate: Locate,
): Imported {
  const imported: Array<{ projectID: string; name: string; settings: ProjectsConfig.Settings }> = []
  const skipped: Unusable[] = []
  let current = file

  for (const key of new Set(keys)) {
    const preset = found.presets.find((candidate) => candidate.key === key)
    if (!preset) {
      const reason = found.unusable.find((entry) => entry.key === key)
      skipped.push({ key, name: reason?.name ?? key, reason: reason?.reason ?? "There is no such preset in Claude Desktop's files." })
      continue
    }

    const checked = check(preset, context, knownModel, locate)
    if (!checked.ok) {
      skipped.push({ key, name: preset.name, reason: checked.message })
      continue
    }
    const first = imported.find((item) => item.projectID === checked.place.id)
    if (first) {
      skipped.push({ key, name: preset.name, reason: `"${first.name}" was chosen for the same project; a project keeps one set of settings.` })
      continue
    }

    current = ProjectsConfig.withProject(current, checked.place.id, checked.settings)
    imported.push({ projectID: checked.place.id, name: preset.name, settings: checked.settings })
  }

  return { file: current, imported, skipped }
}
