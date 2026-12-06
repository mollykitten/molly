export * as MollyEnvironments from "./molly-environments.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

/**
 * Environments: presets a session is started from (where it runs, with which model and agent, in a worktree or not), like
 * the presets of Claude Desktop. The server owns the file (`$MOLLY_HOME/environments.json`); the window reads and writes it
 * through this RPC and follows `changed`. Starting a session from an environment is not part of this contract.
 */

/** The built-in environment. It is not stored in the list: it cannot be renamed or removed, only its settings change. */
export const LOCAL_ID = "local"
export const LOCAL_NAME = "Local"

/** What a new worktree's branch is prefixed with when the file says nothing: `molly/<name>`. */
export const DEFAULT_BRANCH_PREFIX = "molly"

export const FolderSettings = Schema.Struct({
  worktree: Schema.optionalKey(Schema.Boolean),
  branch: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyEnvironments.FolderSettings" })
export type FolderSettings = typeof FolderSettings.Type

/** A session that runs on this machine. */
export const LocalTarget = Schema.Struct({
  kind: Schema.Literal("local"),
  /** An absolute directory. */
  cwd: Schema.String,
  /** More directories the session may work in, absolute, none inside another of the set. */
  additionalFolders: Schema.Array(Schema.String),
  /** Per-directory choices, keyed by a directory of the set (`cwd` included). */
  folderSettings: Schema.Record(Schema.String, FolderSettings),
}).annotate({ identifier: "MollyEnvironments.LocalTarget" })
export type LocalTarget = typeof LocalTarget.Type

/** Where a session runs. `ssh` and `cloud` will join this union; today only `local` is read or written. */
export const Target = Schema.Union([LocalTarget]).annotate({ identifier: "MollyEnvironments.Target" })
export type Target = typeof Target.Type

export const ModelRef = Schema.Struct({ providerID: Schema.String, id: Schema.String }).annotate({
  identifier: "MollyEnvironments.ModelRef",
})
export type ModelRef = typeof ModelRef.Type

export const Settings = Schema.Struct({
  model: Schema.optionalKey(ModelRef),
  agent: Schema.optionalKey(Schema.String),
  variant: Schema.optionalKey(Schema.String),
  /** Run in a new git worktree (of `cwd`). */
  worktree: Schema.Boolean,
  /** The worktree's branch. Empty: named from the task, under the file's `branchPrefix`. */
  branch: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyEnvironments.Settings" })
export type Settings = typeof Settings.Type

export const Environment = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** Milliseconds since the epoch. */
  createdAt: Schema.Number,
  lastUsedAt: Schema.Number,
  target: Target,
  settings: Settings,
}).annotate({ identifier: "MollyEnvironments.Environment" })
export type Environment = typeof Environment.Type

/** What the window sends to save: no `id` creates, an existing `id` replaces. The times are the server's. */
export const EnvironmentInput = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  name: Schema.String,
  target: Target,
  settings: Settings,
}).annotate({ identifier: "MollyEnvironments.EnvironmentInput" })
export type EnvironmentInput = typeof EnvironmentInput.Type

export const Local = Schema.Struct({
  id: Schema.Literal(LOCAL_ID),
  name: Schema.String,
  settings: Settings,
}).annotate({ identifier: "MollyEnvironments.Local" })
export type Local = typeof Local.Type

export const List = Schema.Struct({
  /** Newest `lastUsedAt` first, then by name. `Local` is not in it. */
  environments: Schema.Array(Environment),
  local: Local,
  branchPrefix: Schema.String,
  /** The file could not be read. Nothing is overwritten until it is fixed by hand. */
  error: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyEnvironments.List" })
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
  /** The start of the Claude account's id; only when the files hold more than one account. */
  account: Schema.optionalKey(Schema.String),
  /** How its model or effort was mapped, when it was not the same: the row says it, the import still works. */
  note: Schema.optionalKey(Schema.String),
  /** Why it would not import as it is, in a sentence. */
  problem: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyEnvironments.Preset" })
export type Preset = typeof Preset.Type

/** Something in a Claude Desktop file that cannot become an environment at all. */
export const Skipped = Schema.Struct({
  /** The preset's name, or the file that could not be read. */
  name: Schema.String,
  reason: Schema.String,
}).annotate({ identifier: "MollyEnvironments.Skipped" })
export type Skipped = typeof Skipped.Type

export const Presets = Schema.Struct({
  presets: Schema.Array(Preset),
  skipped: Schema.Array(Skipped),
}).annotate({ identifier: "MollyEnvironments.Presets" })
export type Presets = typeof Presets.Type

export const ImportResult = Schema.Struct({
  imported: Schema.Array(Environment),
  /** The keys that were not imported, each with the reason (a folder that is gone, a rule it breaks). */
  skipped: Schema.Array(Schema.Struct({ key: Schema.String, name: Schema.String, reason: Schema.String })),
}).annotate({ identifier: "MollyEnvironments.ImportResult" })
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
export function environmentBranch(prefix: string, slug: string): string {
  const head = prefix.trim().replace(/\/+$/, "")

  return head ? `${head}/${slug}` : slug
}

const Invalid = Schema.toStandardSchemaV1(Schema.Struct({ message: Schema.String }))
const Empty = Schema.Struct({})

export const Definition = Rpc.define({
  id: "molly.environments",
  methods: {
    /** The file read again on every call. A damaged file is `error`, never an exception. */
    list: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(List),
    },
    /** Creates (no `id`) or replaces (known `id`) an environment. Refused as `invalid` when a rule is broken or the file is damaged. */
    save: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ environment: EnvironmentInput })),
      output: Schema.toStandardSchemaV1(Environment),
      errors: { invalid: Invalid },
    },
    /** Removes an environment. An id that is not there is not an error. `Local` cannot be removed (`invalid`). */
    remove: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String })),
      output: Schema.toStandardSchemaV1(Empty),
      errors: { invalid: Invalid },
    },
    /** Marks an environment as just used (`lastUsedAt`). An id that is not there, and `local`, are ignored. */
    touch: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String })),
      output: Schema.toStandardSchemaV1(Empty),
      errors: { invalid: Invalid },
    },
    /** The settings of the built-in `Local`. */
    setLocal: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ settings: Settings })),
      output: Schema.toStandardSchemaV1(Local),
      errors: { invalid: Invalid },
    },
    /** The presets in Claude Desktop's own files, read now. Reads those files only, and only when asked. */
    presets: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(Presets),
    },
    /** Turns the chosen presets (`Preset.key`) into environments. One that cannot be imported is `skipped` with a reason. */
    import: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ keys: Schema.Array(Schema.String) })),
      output: Schema.toStandardSchemaV1(ImportResult),
      errors: { invalid: Invalid },
    },
    /**
     * Records the extra folders a session may write besides its worktree (the sandbox reads this; `session-folders.ts` in
     * the sandbox package). Each folder must be one of the environment's own folders or a worktree of the same repository
     * as one of them, so a session can only be bound to places the user listed. Refused as `invalid` otherwise.
     */
    bind: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({ environmentID: Schema.String, sessionID: Schema.String, folders: Schema.Array(Schema.String) }),
      ),
      output: Schema.toStandardSchemaV1(Schema.Struct({ folders: Schema.Array(Schema.String) })),
      errors: { invalid: Invalid },
    },
    /** The extra folders recorded for a session, as the sandbox will use them. Empty for a session in no environment. */
    folders: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ folders: Schema.Array(Schema.String) })),
    },
  },
  events: {
    changed: { schema: Schema.toStandardSchemaV1(Empty) },
  },
})
