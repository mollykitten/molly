export * as ClaudePresets from "./environments-claude.js"

import { lstatSync, readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { MollyEnvironments } from "@opencode/schema/molly-environments"
import { EnvironmentsConfig } from "./environments-config.js"

/**
 * Importing session presets from Claude Desktop. It reads exactly two files, and only when the user asks (`presets` and
 * `import` of the RPC): `ccd-session-presets.json` in Claude's and in Claude-Home's Application Support folder. Nothing
 * else of Claude's is opened: no settings, no credentials, no keychain. A preset is read tolerantly (any field may be
 * missing); one that cannot become an environment is reported with the reason instead of failing the rest.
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
  readonly folderSettings: Readonly<Record<string, MollyEnvironments.FolderSettings>>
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
  const cwd = EnvironmentsConfig.absolutePath(written, home)
  if (!cwd) return unusable(`Its folder "${written}" is not an absolute path.`)

  const additionalFolders: string[] = []
  if (Array.isArray(target.additionalFolders)) {
    for (const item of target.additionalFolders) {
      const entry = text(item)
      if (!entry) continue
      const folder = EnvironmentsConfig.absolutePath(entry, home)
      if (!folder) return unusable(`Its additional folder "${entry}" is not an absolute path.`)
      additionalFolders.push(folder)
    }
  }

  const folderSettings: Record<string, MollyEnvironments.FolderSettings> = {}
  if (isRecord(target.folderSettings)) {
    for (const [folderText, value] of Object.entries(target.folderSettings)) {
      const folder = EnvironmentsConfig.absolutePath(folderText, home)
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
  const seen = new Set<string>()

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
    // The same preset is often in Claude and in Claude-Home (and under two accounts): listed once, by folder and name.
    for (const preset of found.presets) {
      const same = `${preset.cwd}\0${preset.name.toLowerCase()}`
      if (seen.has(same)) continue
      seen.add(same)
      presets.push(preset)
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

/**
 * Claude's `modelId` as a Claude Agent model: the same ID when the catalog has it, else the alias of its family (`opus`,
 * `sonnet`, `haiku`, `fable`), else none. `[1m]` (the long-context form of an ID) is tried bare after the full ID.
 */
export function mapModel(modelId: string, knownModel: KnownModel): { providerID: string; id: string } | undefined {
  const lower = modelId.toLowerCase()
  const candidates = [lower, lower.replace(/\[1m\]$/, "")]
  const family = FAMILIES.find((name) => lower.includes(name))
  if (family) candidates.push(family)
  for (const id of candidates) {
    const model = { providerID: PROVIDER_ID, id }
    if (knownModel(model)) return model
  }
  return undefined
}

/** What a preset would be saved as: Claude's `modelId` is a Claude Agent model (see `mapModel`), `effort` is the `variant`. */
export function draftOf(preset: Parsed, name: string, knownModel: KnownModel): EnvironmentsConfig.Input {
  // Claude may keep settings for a folder it no longer lists; they have nothing to apply to, so they are left behind.
  const folders = new Set([preset.cwd, ...preset.additionalFolders])
  const folderSettings = Object.fromEntries(Object.entries(preset.folderSettings).filter(([folder]) => folders.has(folder)))
  const model = preset.modelId ? mapModel(preset.modelId, knownModel) : undefined
  return {
    name,
    target: {
      kind: "local",
      cwd: preset.cwd,
      additionalFolders: preset.additionalFolders,
      folderSettings,
    },
    settings: {
      ...(model ? { model } : {}),
      ...(preset.effort ? { variant: preset.effort } : {}),
      worktree: preset.worktree,
      ...(preset.branch ? { branch: preset.branch } : {}),
    },
  }
}

/** The import dialog's rows. `problem` is what would stop the preset from importing as it is. */
export function rows(found: Found, file: EnvironmentsConfig.File, context: EnvironmentsConfig.Context, knownModel: KnownModel): MollyEnvironments.Presets {
  const taken = EnvironmentsConfig.takenNames(file)
  // An account is named in the list only when there is more than one to tell apart.
  const several = new Set(found.presets.flatMap((preset) => (preset.account === undefined ? [] : [preset.account]))).size > 1

  return {
    presets: found.presets.map((preset): MollyEnvironments.Preset => {
      const checked = EnvironmentsConfig.validate(draftOf(preset, EnvironmentsConfig.uniqueName(preset.name, taken), knownModel), file, context)
      return {
        key: preset.key,
        name: preset.name,
        cwd: preset.cwd,
        additionalFolders: preset.additionalFolders,
        worktree: preset.worktree,
        exists: context.probe.isDirectory(preset.cwd),
        ...(several && preset.account !== undefined ? { account: preset.account.slice(0, 8) } : {}),
        ...(checked.ok ? {} : { problem: checked.message }),
      }
    }),
    skipped: found.unusable.map(({ name, reason }) => ({ name, reason })),
  }
}

export interface Imported {
  readonly file: EnvironmentsConfig.File
  readonly imported: ReadonlyArray<EnvironmentsConfig.Environment>
  readonly skipped: ReadonlyArray<Unusable>
}

/**
 * The chosen presets (`keys`) added to `file`. A name that is taken becomes `<name> (imported)`, then `(imported 2)`. A key
 * that is unknown, a preset that could not be read, and one that breaks a rule (a folder that is gone, a worktree where
 * there is no repository) are `skipped` with the reason; the others are imported all the same.
 */
export function importPresets(
  keys: ReadonlyArray<string>,
  found: Found,
  file: EnvironmentsConfig.File,
  context: EnvironmentsConfig.Context,
  knownModel: KnownModel,
  options: EnvironmentsConfig.Options = {},
): Imported {
  const now = options.now ?? Date.now()
  const taken = EnvironmentsConfig.takenNames(file)
  const imported: EnvironmentsConfig.Environment[] = []
  const skipped: Unusable[] = []
  let current = file

  for (const key of new Set(keys)) {
    const preset = found.presets.find((candidate) => candidate.key === key)
    if (!preset) {
      const reason = found.unusable.find((entry) => entry.key === key)
      skipped.push({ key, name: reason?.name ?? key, reason: reason?.reason ?? "There is no such preset in Claude Desktop's files." })
      continue
    }

    const name = EnvironmentsConfig.uniqueName(preset.name, taken)
    const created = preset.createdAt ?? now
    const checked = EnvironmentsConfig.validate(draftOf(preset, name, knownModel), current, context, {
      ...options,
      now,
      times: { createdAt: created, lastUsedAt: preset.lastUsedAt ?? created },
    })
    if (!checked.ok) {
      skipped.push({ key, name: preset.name, reason: checked.message })
      continue
    }

    taken.add(name.toLowerCase())
    current = EnvironmentsConfig.withEnvironment(current, checked.value)
    imported.push(checked.value)
  }

  return { file: current, imported, skipped }
}
