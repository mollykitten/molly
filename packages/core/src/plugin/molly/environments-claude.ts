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

/** One preset's fields. `home` expands the `~` Claude may have written in a path. */
function parsePreset(raw: unknown, source: SourceName, position: number, home: string): { preset: Parsed } | { unusable: Unusable } {
  const fallback = `preset #${position + 1}`
  if (!isRecord(raw)) return { unusable: { key: `${source}:#${position}`, name: fallback, reason: "It is not an object." } }

  const id = typeof raw.id === "string" || typeof raw.id === "number" ? String(raw.id) : undefined
  const key = `${source}:${id ?? `#${position}`}`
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

  const settings = isRecord(raw.settings) ? raw.settings : {}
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
    },
  }
}

/** The presets in one file's text: an array, or `{ presets: [...] }`. A text that is neither is one unusable entry. */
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

  const list = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.presets) ? raw.presets : undefined
  if (!list) return { presets: [], unusable: [{ key: source, name: file, reason: "It holds no list of presets." }] }

  const presets: Parsed[] = []
  const unusable: Unusable[] = []
  for (const [position, item] of list.entries()) {
    const parsed = parsePreset(item, source, position, home)
    if ("preset" in parsed) presets.push(parsed.preset)
    else unusable.push(parsed.unusable)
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
    presets.push(...found.presets)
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

/** What a preset would be saved as: Claude's `modelId` is `claude-agent/<modelId>` when the catalog has it, `effort` is the `variant`. */
export function draftOf(preset: Parsed, name: string, knownModel: KnownModel): EnvironmentsConfig.Input {
  // Claude may keep settings for a folder it no longer lists; they have nothing to apply to, so they are left behind.
  const folders = new Set([preset.cwd, ...preset.additionalFolders])
  const folderSettings = Object.fromEntries(Object.entries(preset.folderSettings).filter(([folder]) => folders.has(folder)))
  const model = preset.modelId ? { providerID: PROVIDER_ID, id: preset.modelId } : undefined
  return {
    name,
    target: {
      kind: "local",
      cwd: preset.cwd,
      additionalFolders: preset.additionalFolders,
      folderSettings,
    },
    settings: {
      ...(model && knownModel(model) ? { model } : {}),
      ...(preset.effort ? { variant: preset.effort } : {}),
      worktree: preset.worktree,
      ...(preset.branch ? { branch: preset.branch } : {}),
    },
  }
}

/** The import dialog's rows. `problem` is what would stop the preset from importing as it is. */
export function rows(found: Found, file: EnvironmentsConfig.File, context: EnvironmentsConfig.Context, knownModel: KnownModel): MollyEnvironments.Presets {
  const taken = EnvironmentsConfig.takenNames(file)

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
