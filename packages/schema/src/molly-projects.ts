export * as MollyProjects from "./molly-projects.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

/**
 * Project settings: what a session started in a project gets besides its main folder (extra folders, a worktree, a branch,
 * a model and an effort), and the defaults for a project with no settings of its own. A project is the core's (a repository,
 * or a folder without one); its name lives in the project table. The server owns the file (`$MOLLY_HOME/projects.json`);
 * the window reads and writes it through this RPC and follows `changed`.
 */

/** What a new worktree's branch is prefixed with when the file says nothing: `molly/<name>`. */
export const DEFAULT_BRANCH_PREFIX = "molly"

export const FolderSettings = Schema.Struct({
  worktree: Schema.optionalKey(Schema.Boolean),
  branch: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyProjects.FolderSettings" })
export type FolderSettings = typeof FolderSettings.Type

export const ModelRef = Schema.Struct({ providerID: Schema.String, id: Schema.String }).annotate({
  identifier: "MollyProjects.ModelRef",
})
export type ModelRef = typeof ModelRef.Type

export const ProjectSettings = Schema.Struct({
  /** More directories a session may work in, absolute, none inside another or the project's main folder. */
  additionalFolders: Schema.Array(Schema.String),
  /** Per-directory choices, keyed by a directory of the set (the main folder included). */
  folderSettings: Schema.Record(Schema.String, FolderSettings),
  /** Run the main folder in a new git worktree. */
  worktree: Schema.Boolean,
  /** The worktree's branch. Empty: named from the task, under the file's `branchPrefix`. */
  branch: Schema.optionalKey(Schema.String),
  model: Schema.optionalKey(ModelRef),
  variant: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyProjects.ProjectSettings" })
export type ProjectSettings = typeof ProjectSettings.Type

/** What a project with no settings of its own starts with. */
export const Defaults = Schema.Struct({
  worktree: Schema.Boolean,
  model: Schema.optionalKey(ModelRef),
  variant: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyProjects.Defaults" })
export type Defaults = typeof Defaults.Type

export const Entry = Schema.Struct({
  projectID: Schema.String,
  /** The project's main folder (its canonical directory). */
  directory: Schema.String,
  name: Schema.optionalKey(Schema.String),
  settings: ProjectSettings,
}).annotate({ identifier: "MollyProjects.Entry" })
export type Entry = typeof Entry.Type

/** How many environments the one-time move to projects carried over and left out, until the window has said so. */
export const Migration = Schema.Struct({
  migrated: Schema.Number,
  skipped: Schema.Number,
}).annotate({ identifier: "MollyProjects.Migration" })
export type Migration = typeof Migration.Type

export const List = Schema.Struct({
  /** The projects that have settings, most recently active first. */
  projects: Schema.Array(Entry),
  defaults: Defaults,
  branchPrefix: Schema.String,
  /** The file could not be read. Nothing is overwritten until it is fixed by hand. */
  error: Schema.optionalKey(Schema.String),
  /** The move from environments, until `ackMigration`. */
  migration: Schema.optionalKey(Migration),
}).annotate({ identifier: "MollyProjects.List" })
export type List = typeof List.Type

/** A preset found in a Claude Desktop file, as the import dialog lists it. */
export const Preset = Schema.Struct({
  /** What `import` takes. Stable while the file keeps the preset's id. */
  key: Schema.String,
  name: Schema.String,
  cwd: Schema.String,
  additionalFolders: Schema.Array(Schema.String),
  worktree: Schema.Boolean,
  /** `cwd` is a directory on this machine. */
  exists: Schema.Boolean,
  /** The project of `cwd` has settings already, and importing replaces them. */
  replaces: Schema.optionalKey(Schema.Boolean),
  /** The start of the Claude account's id; only when the files hold more than one account. */
  account: Schema.optionalKey(Schema.String),
  /** How its model or effort was mapped, when it was not the same: the row says it, the import still works. */
  note: Schema.optionalKey(Schema.String),
  /** Why it would not import as it is, in a sentence. */
  problem: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyProjects.Preset" })
export type Preset = typeof Preset.Type

/** Something in a Claude Desktop file that cannot become project settings at all. */
export const Skipped = Schema.Struct({
  /** The preset's name, or the file that could not be read. */
  name: Schema.String,
  reason: Schema.String,
}).annotate({ identifier: "MollyProjects.Skipped" })
export type Skipped = typeof Skipped.Type

export const Presets = Schema.Struct({
  presets: Schema.Array(Preset),
  skipped: Schema.Array(Skipped),
}).annotate({ identifier: "MollyProjects.Presets" })
export type Presets = typeof Presets.Type

export const ImportResult = Schema.Struct({
  imported: Schema.Array(Entry),
  /** The keys that were not imported, each with the reason (a folder that is gone, a rule it breaks). */
  skipped: Schema.Array(Schema.Struct({ key: Schema.String, name: Schema.String, reason: Schema.String })),
}).annotate({ identifier: "MollyProjects.ImportResult" })
export type ImportResult = typeof ImportResult.Type

export type BranchNameProblem = "empty" | "space" | "dots" | "start" | "end" | "characters" | "slashes" | "reserved"

export type BranchNameCheck =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly reason: BranchNameProblem }

/** What git's `check-ref-format` refuses, checked before a request is sent. The name is trimmed. */
export function checkBranchName(input: string): BranchNameCheck {
  const name = input.trim()

  if (name.length === 0) return { ok: false, reason: "empty" }

  if (/\s/.test(name)) return { ok: false, reason: "space" }

  if (name.startsWith("-") || name.startsWith("/") || name.startsWith(".")) return { ok: false, reason: "start" }

  if (name.endsWith("/") || name.endsWith(".") || name.endsWith(".lock")) return { ok: false, reason: "end" }

  if (name.includes("..") || name.includes("@{")) return { ok: false, reason: "dots" }

  if (name.includes("//")) return { ok: false, reason: "slashes" }

  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f~^:?*[\\]/.test(name)) return { ok: false, reason: "characters" }

  if (name === "@" || name === "HEAD") return { ok: false, reason: "reserved" }

  if (name.split("/").some((part) => part.startsWith(".") || part.endsWith(".lock"))) return { ok: false, reason: "end" }

  return { ok: true, name }
}

const FILLER = new Set(["a", "an", "the", "please", "pls", "can", "could", "you", "i", "we", "to", "and", "of"])

/**
 * The branch a task gets by default: the first words of its first line, lowercase, joined by hyphens. Only letters and
 * digits survive (accents folded, other scripts dropped), so the name is always a valid ref and a valid directory name.
 * A task with no usable words gets `task`.
 */
export function branchFromTask(text: string): string {
  const line = text.split("\n").find((item) => item.trim().length > 0) ?? ""

  const words = line
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)

  const meaningful = words.filter((word) => !FILLER.has(word))
  const chosen = (meaningful.length > 0 ? meaningful : words).slice(0, 6).join("-")

  return chosen.slice(0, 40).replace(/-+$/, "") || "task"
}

/** The first of `name`, `name-2`, `name-3`, ... that none of `taken` has. */
export function uniqueName(name: string, taken: Iterable<string>): string {
  const used = new Set(taken)

  if (!used.has(name)) return name

  for (let suffix = 2; suffix < 1000; suffix++) {
    const candidate = `${name}-${suffix}`

    if (!used.has(candidate)) return candidate
  }

  return `${name}-${Date.now()}`
}

/** A worktree directory is named after its branch; a slash in the branch would nest it. */
export function directoryName(branch: string): string {
  return branch.replace(/[\\/]+/g, "-")
}

/** `<prefix>/<slug>`, or just the slug when the prefix is empty. */
export function prefixedBranch(prefix: string, slug: string): string {
  const head = prefix.trim().replace(/\/+$/, "")

  return head ? `${head}/${slug}` : slug
}

const Invalid = Schema.toStandardSchemaV1(Schema.Struct({ message: Schema.String }))
const Empty = Schema.Struct({})

export const Definition = Rpc.define({
  id: "molly.projects",
  methods: {
    /** The file read again on every call. A damaged file is `error`, never an exception. */
    list: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(List),
    },
    /** Replaces a project's settings. Refused as `invalid` for an unknown project, a broken rule or a damaged file. */
    save: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ projectID: Schema.String, settings: ProjectSettings })),
      output: Schema.toStandardSchemaV1(Entry),
      errors: { invalid: Invalid },
    },
    /** Drops a project's settings: it starts with the defaults again. A project with none is not an error. */
    reset: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ projectID: Schema.String })),
      output: Schema.toStandardSchemaV1(Empty),
      errors: { invalid: Invalid },
    },
    /** The defaults of a project with no settings of its own. */
    setDefaults: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ defaults: Defaults })),
      output: Schema.toStandardSchemaV1(Defaults),
      errors: { invalid: Invalid },
    },
    /** Marks the move from environments as shown, so `list` stops reporting it. */
    ackMigration: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(Empty),
    },
    /** The presets in Claude Desktop's own files, read now. Reads those files only, and only when asked. */
    presets: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(Presets),
    },
    /**
     * Turns the chosen presets (`Preset.key`) into the settings of the project of each preset's folder, replacing what that
     * project had. One that cannot be imported is `skipped` with a reason.
     */
    import: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ keys: Schema.Array(Schema.String) })),
      output: Schema.toStandardSchemaV1(ImportResult),
      errors: { invalid: Invalid },
    },
    /**
     * Records the extra folders a session may write besides its worktree (the sandbox reads this; `session-folders.ts` in
     * the sandbox package). The project is the server's: the one of the directory the call is made in, which is the new
     * session's. Each folder must be the project's main folder, one of its additional folders, or a worktree of the same
     * repository as one of them, so a session can only be bound to places the user listed. Refused as `invalid` otherwise.
     */
    bind: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String, folders: Schema.Array(Schema.String) })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ folders: Schema.Array(Schema.String) })),
      errors: { invalid: Invalid },
    },
    /** The extra folders recorded for a session, as the sandbox will use them. Empty for a session that has none. */
    folders: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ folders: Schema.Array(Schema.String) })),
    },
  },
  events: {
    changed: { schema: Schema.toStandardSchemaV1(Empty) },
  },
})
