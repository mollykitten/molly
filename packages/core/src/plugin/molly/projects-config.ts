export * as ProjectsConfig from "./projects-config.js"

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { expandHome, isWithin } from "@molly/plugin-sandbox/paths"
import { protectedPlace } from "@molly/plugin-sandbox/session-folders"
import { MollyProjects } from "@opencode/schema/molly-projects"
import { Effect } from "effect"
import { MollyHome } from "./home.js"
import { ModelsConfig } from "./models-config.js"
import { ProjectsBind } from "./projects-bind.js"

/**
 * `$MOLLY_HOME/projects.json`: the settings of each project (by the core's project id), the defaults for a project with none,
 * and the branch prefix. Parsing, the rules saved settings must keep, the edits and the rendering are pure functions; the few
 * that touch the disk (`load`, `update`, `diskProbe`) say so. A file that does not parse is an error value, never a reason
 * to rewrite it: `update` refuses to write while the file is damaged, so a typo made by hand cannot cost anyone their settings.
 */

export type Settings = MollyProjects.ProjectSettings
export type Defaults = MollyProjects.Defaults

/** The most the file may weigh. Settings are small; this only stops a pipe or a runaway file from being read. */
export const MAX_FILE = 1024 * 1024

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string }

const ok = <T>(value: T): Result<T> => ({ ok: true, value })
const fail = (message: string): { readonly ok: false; readonly message: string } => ({ ok: false, message })

export interface File {
  readonly version: 1
  /** Absent means `molly`. */
  readonly branchPrefix?: string
  readonly defaults?: Defaults
  readonly projects: Readonly<Record<string, Settings>>
}

export const empty: File = { version: 1, projects: {} }

export const DEFAULT_DEFAULTS: Defaults = { worktree: false }

/** The settings of a project that has none: the defaults' worktree, model and effort, and no extra folders. */
export const settingsOf = (defaults: Defaults): Settings => ({
  additionalFolders: [],
  folderSettings: {},
  worktree: defaults.worktree,
  ...(defaults.model ? { model: defaults.model } : {}),
  ...(defaults.variant ? { variant: defaults.variant } : {}),
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const text = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed === "" ? undefined : trimmed
}

/** The reason a branch name is refused, as a clause: `"a b" has a space in it`. */
export function branchProblem(name: string, reason: MollyProjects.BranchNameProblem): string {
  const why: Record<MollyProjects.BranchNameProblem, string> = {
    empty: "is empty",
    space: "has a space in it",
    dots: 'has ".." or "@{" in it',
    start: 'starts with "-", "." or "/"',
    end: 'ends with "/", "." or ".lock"',
    characters: "has a character git does not allow in a branch name",
    slashes: 'has "//" in it',
    reserved: "is reserved by git",
  }
  return `The branch name "${name}" ${why[reason]}.`
}

/** `~` and `$HOME` expanded, then made absolute. `undefined` for a relative path: nothing here is relative to anything. */
export function absolutePath(written: string, home: string): string | undefined {
  const trimmed = written.trim()
  if (trimmed === "") return undefined
  const expanded = expandHome(trimmed, home)
  return path.isAbsolute(expanded) ? path.resolve(expanded) : undefined
}

/* ---------------------------------------------------------------- parsing */

function parseModel(raw: unknown, label: string): Result<MollyProjects.ModelRef | undefined> {
  if (raw === undefined) return ok(undefined)
  const providerID = isRecord(raw) ? text(raw.providerID) : undefined
  const id = isRecord(raw) ? text(raw.id) : undefined
  if (!providerID || !id) return fail(`${label}.model needs a providerID and an id.`)
  return ok({ providerID, id })
}

function parseDefaults(raw: unknown): Result<Defaults> {
  if (raw === undefined || raw === null) return ok(DEFAULT_DEFAULTS)
  if (!isRecord(raw)) return fail("defaults must be an object.")
  const model = parseModel(raw.model, "defaults")
  if (!model.ok) return model
  if (raw.worktree !== undefined && typeof raw.worktree !== "boolean") return fail("defaults.worktree must be true or false.")
  const variant = text(raw.variant)
  return ok({
    worktree: raw.worktree === true,
    ...(model.value ? { model: model.value } : {}),
    ...(variant ? { variant } : {}),
  })
}

function parseSettings(raw: unknown, label: string, home: string): Result<Settings> {
  if (!isRecord(raw)) return fail(`${label} must be an object.`)

  const additional: string[] = []
  if (raw.additionalFolders !== undefined) {
    if (!Array.isArray(raw.additionalFolders)) return fail(`${label}.additionalFolders must be a list.`)
    for (const item of raw.additionalFolders) {
      const folder = typeof item === "string" ? absolutePath(item, home) : undefined
      if (!folder) return fail(`${label}: every additional folder must be an absolute path.`)
      additional.push(folder)
    }
  }

  const folderSettings: Record<string, MollyProjects.FolderSettings> = {}
  if (raw.folderSettings !== undefined) {
    if (!isRecord(raw.folderSettings)) return fail(`${label}.folderSettings must be an object.`)
    for (const [key, value] of Object.entries(raw.folderSettings)) {
      const folder = absolutePath(key, home)
      if (!folder || !isRecord(value)) return fail(`${label}: folderSettings needs an absolute path and an object for each folder.`)
      const branch = text(value.branch)
      folderSettings[folder] = {
        ...(typeof value.worktree === "boolean" ? { worktree: value.worktree } : {}),
        ...(branch ? { branch } : {}),
      }
    }
  }

  const model = parseModel(raw.model, label)
  if (!model.ok) return model
  if (raw.worktree !== undefined && typeof raw.worktree !== "boolean") return fail(`${label}.worktree must be true or false.`)
  const variant = text(raw.variant)
  const branch = text(raw.branch)

  return ok({
    additionalFolders: additional,
    folderSettings,
    worktree: raw.worktree === true,
    ...(branch ? { branch } : {}),
    ...(model.value ? { model: model.value } : {}),
    ...(variant ? { variant } : {}),
  })
}

/** The file's text as a `File`. No text (no file) and blank text are an empty file; anything else that is wrong is a message. */
export function parse(content: string | undefined, home = os.homedir()): Result<File> {
  if (content === undefined || content.trim() === "") return ok(empty)

  let raw: unknown
  try {
    raw = JSON.parse(content)
  } catch (error) {
    return fail(`Not valid JSON (${error instanceof Error ? error.message : String(error)}).`)
  }
  if (!isRecord(raw)) return fail("It must hold a JSON object.")

  if (raw.version !== undefined && raw.version !== 1)
    return fail(`Version ${JSON.stringify(raw.version)} is not known to this molly (it reads version 1).`)

  let branchPrefix: string | undefined
  if (raw.branchPrefix !== undefined) {
    const prefix = typeof raw.branchPrefix === "string" ? MollyProjects.checkBranchName(raw.branchPrefix) : undefined
    if (!prefix?.ok) return fail("branchPrefix cannot be part of a git branch name.")
    branchPrefix = prefix.name
  }

  const defaults = raw.defaults === undefined ? undefined : parseDefaults(raw.defaults)
  if (defaults && !defaults.ok) return defaults

  if (raw.projects !== undefined && !isRecord(raw.projects)) return fail("projects must be an object keyed by project id.")

  const projects: Record<string, Settings> = {}
  for (const [id, item] of Object.entries(raw.projects ?? {})) {
    const parsed = parseSettings(item, `projects["${id}"]`, home)
    if (!parsed.ok) return parsed
    projects[id] = parsed.value
  }

  return { ok: true, value: { version: 1, ...(branchPrefix ? { branchPrefix } : {}), ...(defaults ? { defaults: defaults.value } : {}), projects } }
}

/* -------------------------------------------------------------- rendering */

export function render(file: File): string {
  const out: Record<string, unknown> = { version: 1 }
  if (file.branchPrefix !== undefined) out.branchPrefix = file.branchPrefix
  if (file.defaults !== undefined) out.defaults = file.defaults
  out.projects = file.projects
  return `${JSON.stringify(out, null, 2)}\n`
}

export const defaultsOf = (file: File): Defaults => file.defaults ?? DEFAULT_DEFAULTS

export const branchPrefixOf = (file: File): string => file.branchPrefix ?? MollyProjects.DEFAULT_BRANCH_PREFIX

/** A project of the core's registry, as much of it as the list shows. */
export interface Known {
  readonly id: string
  readonly canonical: string
  readonly name?: string
}

export const entryOf = (project: Known, settings: Settings): MollyProjects.Entry => ({
  projectID: project.id,
  directory: project.canonical,
  ...(project.name ? { name: project.name } : {}),
  settings,
})

/**
 * What `list` answers: the projects of `known` (in its order, the most recently active first) that have settings. Settings
 * of a project the registry no longer knows stay in the file and out of the list. `error` is the damaged-file message,
 * and then the list is empty rather than a guess.
 */
export function view(file: File, known: ReadonlyArray<Known>, error?: string): MollyProjects.List {
  return {
    projects: known.flatMap((project) => {
      const settings = file.projects[project.id]
      return settings ? [entryOf(project, settings)] : []
    }),
    defaults: defaultsOf(file),
    branchPrefix: branchPrefixOf(file),
    ...(error === undefined ? {} : { error }),
  }
}

/* ------------------------------------------------------------ validation */

/** What validation asks of the disk, so tests (and the import preview) need no real folders for the rules themselves. */
export interface Probe {
  isDirectory(folder: string): boolean
  /** There is a `.git` in the folder itself, file (a worktree or a submodule) or directory. */
  hasGit(folder: string): boolean
  /** The folder after symlinks, or the folder itself when it is not there. */
  real(folder: string): string
  /** The shared git directory of the repository the folder belongs to (a checkout and its worktrees share one), if any. */
  repository?(folder: string): string | undefined
}

export const diskProbe: Probe = {
  isDirectory: (folder) => {
    try {
      return statSync(folder).isDirectory()
    } catch {
      return false
    }
  },
  hasGit: (folder) => existsSync(path.join(folder, ".git")),
  repository: (folder) => ProjectsBind.commonDir(folder),
  real: (folder) => {
    try {
      return realpathSync(folder)
    } catch {
      return folder
    }
  },
}

export interface Context {
  readonly home: string
  readonly mollyHome: string
  readonly probe: Probe
  /** Where XDG points the server's own folders; the process's environment when not given. */
  readonly env?: Record<string, string | undefined>
}

export function defaultContext(env: Record<string, string | undefined> = process.env): Context {
  return { home: os.homedir(), mollyHome: MollyHome.dir(env), probe: diskProbe, env }
}

/** A path as it is and as the disk says it is, so `/tmp/x` and `/private/tmp/x` are the same folder to every rule below. */
const forms = (folder: string, probe: Probe) => [...new Set([folder, probe.real(folder)])]

const same = (a: string, b: string, probe: Probe) => forms(a, probe).some((x) => forms(b, probe).includes(x))
/** `outer` is `inner` or holds it. */
const holds = (outer: string, inner: string, probe: Probe) =>
  forms(outer, probe).some((x) => forms(inner, probe).some((y) => isWithin(y, x)))

/** The defaults, trimmed and checked. */
export function cleanDefaults(defaults: Defaults): Result<Defaults> {
  let model: MollyProjects.ModelRef | undefined
  if (defaults.model !== undefined) {
    const providerID = text(defaults.model.providerID)
    const id = text(defaults.model.id)
    if (!providerID || !id) return fail("The model needs a provider and a model id.")
    model = { providerID, id }
  }
  const variant = text(defaults.variant)
  return ok({
    worktree: defaults.worktree === true,
    ...(model ? { model } : {}),
    ...(variant ? { variant } : {}),
  })
}

/**
 * Whether `settings` may be saved for a project whose main folder is `main`, and the settings it becomes. The main folder
 * is the project's and is not edited here; the disk is asked only through `context.probe`.
 */
export function validate(settings: Settings, main: string, context: Context): Result<Settings> {
  const { home, mollyHome, probe } = context

  const cwd = absolutePath(main, home)
  if (!cwd) return fail(`"${main}" is not an absolute path.`)

  const additional: string[] = []
  for (const written of settings.additionalFolders) {
    const folder = absolutePath(written, home)
    if (!folder) return fail(`"${written}" is not an absolute path.`)
    additional.push(folder)
  }

  const set = [cwd, ...additional]
  for (const folder of set) if (!probe.isDirectory(folder)) return fail(`"${folder}" is not a folder on this machine.`)

  for (const folder of set) {
    if (folder === path.parse(folder).root) return fail("The root folder cannot be a project's folder.")
    if (holds(folder, home, probe)) return fail(`"${folder}" is your home folder or holds it; choose a folder inside it.`)
    if (holds(mollyHome, folder, probe)) return fail(`"${folder}" is inside molly's own data folder.`)
    // The sandbox refuses a folder that holds the data folder too, so saving one would only fail at every start.
    if (holds(folder, mollyHome, probe)) return fail(`"${folder}" holds molly's own data folder.`)
    // The same rule the sandbox applies when a session starts (system folders, Library, .ssh, .config, .local, the cloud
    // tools' folders, the server's own data): a folder it would refuse at every start is refused here, where it can be fixed.
    // Only for the extra folders: the main folder is the session's own workspace, wherever the user keeps it.
    const closed = folder === cwd ? undefined : protectedPlace(folder, { home, data: mollyHome, env: context.env })
    if (closed) return fail(`"${folder}" ${closed}, so a session cannot write there.`)
  }

  for (const [index, folder] of set.entries()) {
    for (const other of set.slice(0, index)) {
      if (same(folder, other, probe)) return fail(other === cwd ? `"${folder}" is the project's main folder already.` : `"${folder}" is listed twice.`)
      if (holds(other, folder, probe)) return fail(`"${folder}" is inside "${other}"; list only one of them.`)
      if (holds(folder, other, probe)) return fail(`"${folder}" holds "${other}"; list only one of them.`)
    }
  }

  const folderSettings: Record<string, MollyProjects.FolderSettings> = {}
  for (const [written, value] of Object.entries(settings.folderSettings)) {
    const absolute = absolutePath(written, home)
    const folder = absolute ? set.find((candidate) => same(candidate, absolute, probe)) : undefined
    if (!folder) return fail(`"${written}" has settings but is not one of the project's folders.`)
    if (folderSettings[folder]) return fail(`"${folder}" has its settings listed twice.`)

    let branch: string | undefined
    const typed = value.branch?.trim()
    if (typed) {
      const checked = MollyProjects.checkBranchName(typed)
      if (!checked.ok) return fail(branchProblem(typed, checked.reason))
      branch = checked.name
    }
    const entry: MollyProjects.FolderSettings = {
      ...(value.worktree === undefined ? {} : { worktree: value.worktree }),
      ...(branch ? { branch } : {}),
    }
    if (entry.worktree === true && !probe.hasGit(folder)) return fail(`"${folder}" is not a git repository, so it cannot run in a worktree.`)
    if (Object.keys(entry).length > 0) folderSettings[folder] = entry
  }

  let model: MollyProjects.ModelRef | undefined
  if (settings.model !== undefined) {
    const providerID = text(settings.model.providerID)
    const id = text(settings.model.id)
    if (!providerID || !id) return fail("The model needs a provider and a model id.")
    model = { providerID, id }
  }

  let branch: string | undefined
  const written = settings.branch?.trim()
  if (written) {
    const checked = MollyProjects.checkBranchName(written)
    if (!checked.ok) return fail(branchProblem(written, checked.reason))
    branch = checked.name
  }

  const worktree = settings.worktree === true
  if (worktree && !probe.hasGit(cwd)) return fail(`"${cwd}" is not a git repository, so it cannot run in a worktree.`)

  // Every folder that runs in a worktree gets the same new branch, so two of them in one repository (a checkout and a linked
  // worktree of it, say) could never both be made: that start would fail every time, so the settings are refused here.
  const inTrees = [...(worktree ? [cwd] : []), ...additional.filter((folder) => folderSettings[folder]?.worktree === true)]
  const seen = new Map<string, string>()
  for (const folder of inTrees) {
    const repository = probe.repository?.(folder)
    if (repository === undefined) continue
    const other = seen.get(repository)
    if (other !== undefined)
      return fail(`"${other}" and "${folder}" belong to the same repository, so they cannot both run in a worktree (both would need the same branch). Turn the worktree off for one of them.`)
    seen.set(repository, folder)
  }

  const variant = text(settings.variant)

  return ok({
    additionalFolders: additional,
    folderSettings,
    worktree,
    ...(branch ? { branch } : {}),
    ...(model ? { model } : {}),
    ...(variant ? { variant } : {}),
  })
}

/* ------------------------------------------------------------------ edits */

export const withProject = (file: File, projectID: string, settings: Settings): File => ({
  ...file,
  projects: { ...file.projects, [projectID]: settings },
})

export const without = (file: File, projectID: string): File => ({
  ...file,
  projects: Object.fromEntries(Object.entries(file.projects).filter(([id]) => id !== projectID)),
})

export const withDefaults = (file: File, defaults: Defaults): File => ({ ...file, defaults })

/* ------------------------------------------------------------- the disk */

export interface Loaded {
  /** The file's text, `undefined` when there is no file. */
  readonly text: string | undefined
  readonly file: Result<File>
}

/** Reads the file (disk). A file that is missing is an empty one; one that cannot be read or parsed is a message naming it. */
export function load(file: string, home = os.homedir()): Loaded {
  let content: string | undefined
  try {
    let info
    try {
      info = statSync(file)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    if (info) {
      if (!info.isFile() || info.size > MAX_FILE) return { text: undefined, file: fail(`${file} is not a regular file under 1 MB, so it was left alone.`) }
      content = readFileSync(file, "utf8")
    }
  } catch (error) {
    return { text: undefined, file: fail(`${file} could not be read (${error instanceof Error ? error.message : String(error)}).`) }
  }

  const parsed = parse(content, home)
  return { text: content, file: parsed.ok ? parsed : fail(`${file}: ${parsed.message}`) }
}

/**
 * Reads the file, applies `change` and writes the result, all while holding the file's lock (one per real file for the whole
 * process, the same `ModelsConfig.withLocks` the settings pages use), so two writers one after the other each see the
 * other's work. The write goes through a temporary file and a rename. A damaged file stops the update: the message says
 * to fix it first, and nothing is written. Nothing is written either when the change leaves the file as it was.
 */
export const update = <A>(
  file: string,
  change: (current: File) => Result<{ readonly file: File; readonly value: A }>,
  home = os.homedir(),
): Effect.Effect<Result<A>> =>
  Effect.sync((): Result<A> => {
    const current = load(file, home)
    if (!current.file.ok) return fail(`${current.file.message} Fix the file by hand first; nothing was changed.`)

    const next = change(current.file.value)
    if (!next.ok) return next

    const rendered = render(next.value.file)
    if (rendered !== render(current.file.value)) {
      try {
        ModelsConfig.writeText(file, rendered)
      } catch (error) {
        return fail(`${file} could not be written (${error instanceof Error ? error.message : String(error)}).`)
      }
    }
    return ok(next.value.value)
  }).pipe(ModelsConfig.withLocks([file]))
