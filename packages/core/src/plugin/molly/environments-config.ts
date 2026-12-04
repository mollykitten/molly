export * as EnvironmentsConfig from "./environments-config.js"

import { randomUUID } from "node:crypto"
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { expandHome, isWithin } from "@opencode/plugin-molly-sandbox/paths"
import { protectedPlace } from "@opencode/plugin-molly-sandbox/session-folders"
import { MollyEnvironments } from "@opencode/schema/molly-environments"
import { Effect } from "effect"
import { EnvironmentsBind } from "./environments-bind.js"
import { MollyHome } from "./home.js"
import { ModelsConfig } from "./models-config.js"

/**
 * `$MOLLY_HOME/environments.json`: the presets a session is started from. Parsing, the rules a saved environment must
 * keep, the edits and the rendering are pure functions; the few that touch the disk (`load`, `update`, `diskProbe`) say so.
 * A file that does not parse is an error value, never a reason to rewrite it: `update` refuses to write while the file is
 * damaged, so a typo made by hand cannot cost anyone their environments.
 */

export type Environment = MollyEnvironments.Environment
export type Settings = MollyEnvironments.Settings
export type Input = MollyEnvironments.EnvironmentInput

/** The most the file may weigh. Environments are small; this only stops a pipe or a runaway file from being read. */
export const MAX_FILE = 1024 * 1024

/** The longest name an environment may have. */
export const MAX_NAME = 80

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string }

const ok = <T>(value: T): Result<T> => ({ ok: true, value })
const fail = (message: string): { readonly ok: false; readonly message: string } => ({ ok: false, message })

export interface File {
  readonly version: 1
  /** Absent means `molly`. */
  readonly branchPrefix?: string
  readonly builtIns?: { readonly local?: { readonly settings: Settings } }
  readonly environments: ReadonlyArray<Environment>
}

export const empty: File = { version: 1, environments: [] }

export const DEFAULT_SETTINGS: Settings = { worktree: false }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const text = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed === "" ? undefined : trimmed
}

/** The reason a branch name is refused, as a clause: `"a b" has a space in it`. */
export function branchProblem(name: string, reason: MollyEnvironments.BranchNameProblem): string {
  const why: Record<MollyEnvironments.BranchNameProblem, string> = {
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

function parseSettings(raw: unknown, label: string): Result<Settings> {
  if (raw === undefined || raw === null) return ok(DEFAULT_SETTINGS)
  if (!isRecord(raw)) return fail(`${label} must be an object.`)

  let model: MollyEnvironments.ModelRef | undefined
  if (raw.model !== undefined) {
    const providerID = isRecord(raw.model) ? text(raw.model.providerID) : undefined
    const id = isRecord(raw.model) ? text(raw.model.id) : undefined
    if (!providerID || !id) return fail(`${label}.model needs a providerID and an id.`)
    model = { providerID, id }
  }

  if (raw.worktree !== undefined && typeof raw.worktree !== "boolean") return fail(`${label}.worktree must be true or false.`)

  const agent = text(raw.agent)
  const variant = text(raw.variant)
  const branch = text(raw.branch)

  return ok({
    ...(model ? { model } : {}),
    ...(agent ? { agent } : {}),
    ...(variant ? { variant } : {}),
    worktree: raw.worktree === true,
    ...(branch ? { branch } : {}),
  })
}

function parseEnvironment(raw: unknown, index: number, home: string): Result<Environment> {
  const label = `environments[${index}]`
  if (!isRecord(raw)) return fail(`${label} must be an object.`)

  const id = text(raw.id)
  if (!id) return fail(`${label} has no id.`)
  const name = text(raw.name)
  if (!name) return fail(`${label} (${id}) has no name.`)

  const target = raw.target
  if (!isRecord(target) || target.kind !== "local") return fail(`${label} (${name}): only a "local" target is supported.`)
  const cwdText = text(target.cwd)
  const cwd = cwdText ? absolutePath(cwdText, home) : undefined
  if (!cwd) return fail(`${label} (${name}): target.cwd must be an absolute path.`)

  const additional: string[] = []
  if (target.additionalFolders !== undefined) {
    if (!Array.isArray(target.additionalFolders)) return fail(`${label} (${name}): target.additionalFolders must be a list.`)
    for (const item of target.additionalFolders) {
      const folder = typeof item === "string" ? absolutePath(item, home) : undefined
      if (!folder) return fail(`${label} (${name}): every additional folder must be an absolute path.`)
      additional.push(folder)
    }
  }

  const folderSettings: Record<string, MollyEnvironments.FolderSettings> = {}
  if (target.folderSettings !== undefined) {
    if (!isRecord(target.folderSettings)) return fail(`${label} (${name}): target.folderSettings must be an object.`)
    for (const [key, value] of Object.entries(target.folderSettings)) {
      const folder = absolutePath(key, home)
      if (!folder || !isRecord(value)) return fail(`${label} (${name}): folderSettings needs an absolute path and an object for each folder.`)
      const branch = text(value.branch)
      folderSettings[folder] = {
        ...(typeof value.worktree === "boolean" ? { worktree: value.worktree } : {}),
        ...(branch ? { branch } : {}),
      }
    }
  }

  const settings = parseSettings(raw.settings, `${label}.settings`)
  if (!settings.ok) return settings

  const time = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0)

  return ok({
    id,
    name,
    createdAt: time(raw.createdAt),
    lastUsedAt: time(raw.lastUsedAt),
    target: { kind: "local", cwd, additionalFolders: additional, folderSettings },
    settings: settings.value,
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
    const prefix = typeof raw.branchPrefix === "string" ? MollyEnvironments.checkBranchName(raw.branchPrefix) : undefined
    if (!prefix?.ok) return fail("branchPrefix cannot be part of a git branch name.")
    branchPrefix = prefix.name
  }

  let builtIns: File["builtIns"]
  if (raw.builtIns !== undefined) {
    if (!isRecord(raw.builtIns)) return fail("builtIns must be an object.")
    if (raw.builtIns.local !== undefined) {
      if (!isRecord(raw.builtIns.local)) return fail("builtIns.local must be an object.")
      const settings = parseSettings(raw.builtIns.local.settings, "builtIns.local.settings")
      if (!settings.ok) return settings
      builtIns = { local: { settings: settings.value } }
    }
  }

  if (raw.environments !== undefined && !Array.isArray(raw.environments)) return fail("environments must be a list.")

  const environments: Environment[] = []
  for (const [index, item] of (raw.environments ?? []).entries()) {
    const parsed = parseEnvironment(item, index, home)
    if (!parsed.ok) return parsed
    if (environments.some((other) => other.id === parsed.value.id)) return fail(`Two environments have the id "${parsed.value.id}".`)
    environments.push(parsed.value)
  }

  return ok({ version: 1, ...(branchPrefix ? { branchPrefix } : {}), ...(builtIns ? { builtIns } : {}), environments })
}

/* -------------------------------------------------------------- rendering */

export function render(file: File): string {
  const out: Record<string, unknown> = { version: 1 }
  if (file.branchPrefix !== undefined) out.branchPrefix = file.branchPrefix
  if (file.builtIns?.local) out.builtIns = { local: { settings: file.builtIns.local.settings } }
  out.environments = file.environments
  return `${JSON.stringify(out, null, 2)}\n`
}

/** Newest use first, then by name. */
export function sorted(environments: ReadonlyArray<Environment>): Environment[] {
  return environments.toSorted(
    (a, b) => b.lastUsedAt - a.lastUsedAt || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id),
  )
}

export const localOf = (file: File): MollyEnvironments.Local => ({
  id: MollyEnvironments.LOCAL_ID,
  name: MollyEnvironments.LOCAL_NAME,
  settings: file.builtIns?.local?.settings ?? DEFAULT_SETTINGS,
})

export const branchPrefixOf = (file: File): string => file.branchPrefix ?? MollyEnvironments.DEFAULT_BRANCH_PREFIX

/** What `list` answers. `error` is the damaged-file message, and then the list is empty rather than a guess. */
export function view(file: File, error?: string): MollyEnvironments.List {
  return {
    environments: sorted(file.environments),
    local: localOf(file),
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
  repository: (folder) => EnvironmentsBind.commonDir(folder),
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

export interface Options {
  readonly now?: number
  readonly makeId?: () => string
  /** The import keeps the times Claude Desktop recorded. */
  readonly times?: { readonly createdAt: number; readonly lastUsedAt: number }
}

/** A path as it is and as the disk says it is, so `/tmp/x` and `/private/tmp/x` are the same folder to every rule below. */
const forms = (folder: string, probe: Probe) => [...new Set([folder, probe.real(folder)])]

const same = (a: string, b: string, probe: Probe) => forms(a, probe).some((x) => forms(b, probe).includes(x))
/** `outer` is `inner` or holds it. */
const holds = (outer: string, inner: string, probe: Probe) =>
  forms(outer, probe).some((x) => forms(inner, probe).some((y) => isWithin(y, x)))

/** The settings a person can write for any environment, trimmed and checked. `Local` uses it too. */
export function cleanSettings(settings: Settings): Result<Settings> {
  let model: MollyEnvironments.ModelRef | undefined
  if (settings.model !== undefined) {
    const providerID = text(settings.model.providerID)
    const id = text(settings.model.id)
    if (!providerID || !id) return fail("The model needs a provider and a model id.")
    model = { providerID, id }
  }

  let branch: string | undefined
  const written = settings.branch?.trim()
  if (written) {
    const checked = MollyEnvironments.checkBranchName(written)
    if (!checked.ok) return fail(branchProblem(written, checked.reason))
    branch = checked.name
  }

  const agent = text(settings.agent)
  const variant = text(settings.variant)

  return ok({
    ...(model ? { model } : {}),
    ...(agent ? { agent } : {}),
    ...(variant ? { variant } : {}),
    worktree: settings.worktree === true,
    ...(branch ? { branch } : {}),
  })
}

/**
 * Whether `input` may be saved next to `file`'s other environments, and the environment it becomes. Replaces by `input.id`
 * (an id that is not in the file is refused, and `local` is never an environment); no id makes a new one. The disk is
 * asked only through `context.probe`.
 */
export function validate(input: Input, file: File, context: Context, options: Options = {}): Result<Environment> {
  const { home, mollyHome, probe } = context
  const now = options.now ?? Date.now()

  const name = input.name.trim()
  if (name === "") return fail("Give the environment a name.")
  if (name.length > MAX_NAME) return fail(`The name is longer than ${MAX_NAME} characters.`)
  const lower = name.toLowerCase()
  if (lower === MollyEnvironments.LOCAL_NAME.toLowerCase()) return fail(`"${MollyEnvironments.LOCAL_NAME}" is the built-in environment's name.`)

  if (input.id === MollyEnvironments.LOCAL_ID) return fail("Local is built in and cannot be replaced; change its settings instead.")
  const previous = input.id === undefined ? undefined : file.environments.find((environment) => environment.id === input.id)
  if (input.id !== undefined && !previous) return fail("There is no environment with that id.")
  const clash = file.environments.find((other) => other.id !== input.id && other.name.toLowerCase() === lower)
  if (clash) return fail(`Another environment is already called "${clash.name}".`)

  const target = input.target
  if ((target.kind as string) !== "local") return fail('Only a "local" target is supported.')

  const cwd = absolutePath(target.cwd, home)
  if (!cwd) return fail(`"${target.cwd}" is not an absolute path.`)

  const additional: string[] = []
  for (const written of target.additionalFolders) {
    const folder = absolutePath(written, home)
    if (!folder) return fail(`"${written}" is not an absolute path.`)
    additional.push(folder)
  }

  const set = [cwd, ...additional]
  for (const folder of set) if (!probe.isDirectory(folder)) return fail(`"${folder}" is not a folder on this machine.`)

  for (const folder of set) {
    if (folder === path.parse(folder).root) return fail("The root folder cannot be an environment's folder.")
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
      if (same(folder, other, probe)) return fail(other === cwd ? `"${folder}" is the working folder already.` : `"${folder}" is listed twice.`)
      if (holds(other, folder, probe)) return fail(`"${folder}" is inside "${other}"; list only one of them.`)
      if (holds(folder, other, probe)) return fail(`"${folder}" holds "${other}"; list only one of them.`)
    }
  }

  const folderSettings: Record<string, MollyEnvironments.FolderSettings> = {}
  for (const [written, value] of Object.entries(target.folderSettings)) {
    const absolute = absolutePath(written, home)
    const folder = absolute ? set.find((candidate) => same(candidate, absolute, probe)) : undefined
    if (!folder) return fail(`"${written}" has settings but is not one of the environment's folders.`)
    if (folderSettings[folder]) return fail(`"${folder}" has its settings listed twice.`)

    let branch: string | undefined
    const typed = value.branch?.trim()
    if (typed) {
      const checked = MollyEnvironments.checkBranchName(typed)
      if (!checked.ok) return fail(branchProblem(typed, checked.reason))
      branch = checked.name
    }
    const entry: MollyEnvironments.FolderSettings = {
      ...(value.worktree === undefined ? {} : { worktree: value.worktree }),
      ...(branch ? { branch } : {}),
    }
    if (entry.worktree === true && !probe.hasGit(folder)) return fail(`"${folder}" is not a git repository, so it cannot run in a worktree.`)
    if (Object.keys(entry).length > 0) folderSettings[folder] = entry
  }

  const settings = cleanSettings(input.settings)
  if (!settings.ok) return settings
  if (settings.value.worktree && !probe.hasGit(cwd)) return fail(`"${cwd}" is not a git repository, so it cannot run in a worktree.`)

  // Every folder that runs in a worktree gets the same new branch, so two of them in one repository (a checkout and a linked
  // worktree of it, say) could never both be made: that start would fail every time, so the environment is refused here.
  const inTrees = [
    ...(settings.value.worktree ? [cwd] : []),
    ...additional.filter((folder) => folderSettings[folder]?.worktree === true),
  ]
  const seen = new Map<string, string>()
  for (const folder of inTrees) {
    const repository = probe.repository?.(folder)
    if (repository === undefined) continue
    const other = seen.get(repository)
    if (other !== undefined)
      return fail(`"${other}" and "${folder}" belong to the same repository, so they cannot both run in a worktree (both would need the same branch). Turn the worktree off for one of them.`)
    seen.set(repository, folder)
  }

  return ok({
    id: previous?.id ?? (options.makeId ?? randomUUID)(),
    name,
    createdAt: previous?.createdAt ?? options.times?.createdAt ?? now,
    lastUsedAt: previous?.lastUsedAt ?? options.times?.lastUsedAt ?? now,
    target: { kind: "local", cwd, additionalFolders: additional, folderSettings },
    settings: settings.value,
  })
}

/* ------------------------------------------------------------------ edits */

export function withEnvironment(file: File, environment: Environment): File {
  const exists = file.environments.some((other) => other.id === environment.id)
  return {
    ...file,
    environments: exists
      ? file.environments.map((other) => (other.id === environment.id ? environment : other))
      : [...file.environments, environment],
  }
}

export const without = (file: File, id: string): File => ({
  ...file,
  environments: file.environments.filter((environment) => environment.id !== id),
})

export const touched = (file: File, id: string, now: number): File => ({
  ...file,
  environments: file.environments.map((environment) => (environment.id === id ? { ...environment, lastUsedAt: now } : environment)),
})

export const withLocal = (file: File, settings: Settings): File => ({ ...file, builtIns: { ...file.builtIns, local: { settings } } })

/** The name `wanted` can take when `taken` (lowercase names) holds some: itself, then `wanted (imported)`, `wanted (imported 2)`, ... */
export function uniqueName(wanted: string, taken: ReadonlySet<string>): string {
  const base = wanted.trim().slice(0, MAX_NAME).trim()
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? " (imported)" : ` (imported ${n})`
    const candidate = `${base.slice(0, MAX_NAME - suffix.length).trimEnd()}${suffix}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}

/** The lowercase names a new environment may not take. */
export const takenNames = (file: File): Set<string> =>
  new Set([MollyEnvironments.LOCAL_NAME.toLowerCase(), ...file.environments.map((environment) => environment.name.toLowerCase())])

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
 * to fix it first, and nothing is written. Nothing is written either when the change leaves the environments as they were.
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
