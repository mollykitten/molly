import { sameDirectory } from "@opencode/util/path"

// The pure rules behind "run this session in a new worktree": which branch the worktree starts, what its directory is
// called, and, when a session is archived or deleted, whether its worktree may be offered for removal.

const MAX_WORDS = 6

const MAX_LENGTH = 40

/** Words the first line of a task starts with that say nothing about it. */
const FILLER = new Set(["a", "an", "the", "please", "pls", "can", "could", "you", "i", "we", "to", "and", "of"])

/**
 * The branch a task gets by default: the first words of its first line, lowercase, joined by hyphens. Only
 * letters and digits survive (accents folded, other scripts transliterated away), so the name is always a valid ref and
 * a valid directory name. A task with no usable words gets `task`.
 */
export function branchFromTask(text: string): string {
  const line = text.split("\n").find((item) => item.trim().length > 0) ?? ""

  const words = line
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)

  const meaningful = words.filter((word) => !FILLER.has(word))
  const chosen = (meaningful.length > 0 ? meaningful : words).slice(0, MAX_WORDS).join("-")

  return chosen.slice(0, MAX_LENGTH).replace(/-+$/, "") || "task"
}

export type BranchNameCheck = { readonly ok: true; readonly name: string } | { readonly ok: false; readonly reason: BranchNameProblem }

export type BranchNameProblem = "empty" | "space" | "dots" | "start" | "end" | "characters" | "slashes" | "reserved"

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

/** The branch a new worktree starts: the typed name when it is a valid one, else the task's (`auto`, so it is numbered when taken). */
export function newBranchOf(typed: string | undefined, task: string) {
  const checked = typed === undefined ? undefined : checkBranchName(typed)

  return checked?.ok ? { name: checked.name, auto: false } : { name: branchFromTask(task), auto: true }
}

/** The first of `name`, `name-2`, `name-3`, ... that no existing branch has. */
export function uniqueName(name: string, taken: readonly string[]): string {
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

/** The basename of a directory, for a sidebar row that has no checkout information. */
export function directoryLabel(directory: string): string {
  return directory.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) ?? directory
}

/** The worktree a session runs in, by its folder's name; nothing for a session in the project's own checkout. */
export function sessionPlace(input: { directory: string; root: string | undefined }): string | undefined {
  if (!input.root || sameDirectory(input.directory, input.root)) return undefined

  return directoryLabel(input.directory)
}

/** The key of the session metadata that lists the worktrees the session was started in. */
export const WORKTREES_KEY = "molly.worktrees"

/** Metadata of a session started in a saved environment: `{ id, name }`. Display only; a sub-session it starts shows the name. */
export const ENVIRONMENT_KEY = "molly.environment"

export type CreatedWorktree = { readonly directory: string; readonly branch?: string }

/* oxlint-disable anti-slop/no-unknown-parameters, anti-slop/no-runtime-typeof, anti-slop/require-safety-comment-for-type-assertion, anti-slop/no-conditional-empty-object-spread, anti-slop/no-unsafe-dictionary-type -- the metadata of a session and the error of a request are opaque records; this function is where they are read, and anything malformed yields nothing */

/** The worktrees a session recorded when it was started (`metadata[WORKTREES_KEY]`); nothing for a session that did not make any. */
export function createdWorktrees(metadata: unknown): CreatedWorktree[] {
  const listed = typeof metadata === "object" && metadata !== null ? (metadata as Record<string, unknown>)[WORKTREES_KEY] : undefined

  if (!Array.isArray(listed)) return []

  return listed.flatMap((item): CreatedWorktree[] => {
    if (typeof item !== "object" || item === null) return []
    const { directory, branch } = item as { directory?: unknown; branch?: unknown }

    return typeof directory === "string" && directory !== "" ? [{ directory, ...(typeof branch === "string" && branch !== "" ? { branch } : {}) }] : []
  })
}

/* oxlint-enable */

/** Whether `directory` is `parent` or inside it. */
export function insideDirectory(directory: string, parent: string): boolean {
  const normal = (value: string) => value.replace(/[\\/]+$/, "").replaceAll("\\", "/")
  const child = normal(directory)
  const root = normal(parent)

  return child === root || child.startsWith(`${root}/`)
}

/**
 * Whether `directory` is a worktree molly may offer to remove: one the server manages (it has a strategy, which is what
 * `worktree.remove` needs), not the project's own checkout, and not used by another session that is still live (one in the
 * folder or in a folder inside it). Sessions of other projects never share a directory with it.
 */
export function removableWorktree(input: {
  directory: string
  root: string
  /** The project's inventory, `worktree.list`. */
  worktrees: readonly { directory: string; strategy?: string }[]
  /** Every other session of the project that is not archived, as its directory. */
  others: readonly string[]
}): boolean {
  if (sameDirectory(input.directory, input.root)) return false

  const managed = input.worktrees.some((item) => item.strategy !== undefined && sameDirectory(item.directory, input.directory))

  if (!managed) return false

  return !input.others.some((directory) => insideDirectory(directory, input.directory))
}

/** What a linked worktree holds, from `molly.worktrees.inspect`. */
export type Inspection = {
  readonly branch?: string
  readonly ignored: readonly string[]
  readonly ignoredCount: number
  /** `null` when git could not count them. */
  readonly unmerged: number | null
}

export type Verdict =
  | { readonly removable: true }
  | {
      readonly removable: false
      /** Why, as parts the dialog words: the first few ignored files, and the count of commits only this worktree has. */
      readonly reasons: readonly (
        | { readonly type: "branch"; readonly expected?: string; readonly actual?: string }
        | { readonly type: "ignored"; readonly names: readonly string[]; readonly count: number }
        | { readonly type: "unmerged"; readonly count: number }
        /** The check itself failed (git could not count the commits, or the lookup failed): never removed on a guess. */
        | { readonly type: "unchecked" }
      )[]
    }

/**
 * Whether removing a worktree loses nothing git does not already refuse to remove. `git worktree remove` deletes the files
 * git ignores (`.env`, `node_modules`, local databases) without a word and leaves commits only a detached HEAD points at to
 * the garbage collector, so it is offered only when HEAD is the branch the worktree was made on, nothing in it is ignored
 * and no commit exists only there. Modified and untracked files are not a reason: git refuses those, and the dialog asks
 * about them on its own.
 */
export function worktreeVerdict(found: Inspection, expectedBranch: string | undefined): Verdict {
  const reasons: Exclude<Verdict, { removable: true }>["reasons"][number][] = []

  if (found.branch === undefined || (expectedBranch !== undefined && found.branch !== expectedBranch))
    reasons.push({ type: "branch", expected: expectedBranch, actual: found.branch })

  if (found.ignoredCount > 0) reasons.push({ type: "ignored", names: found.ignored.slice(0, 3), count: found.ignoredCount })

  // Not counted is not "none": a worktree whose commits could not be counted is never offered for removal.
  if (found.unmerged === null) reasons.push({ type: "unchecked" })
  else if (found.unmerged > 0) reasons.push({ type: "unmerged", count: found.unmerged })

  return reasons.length === 0 ? { removable: true } : { removable: false, reasons }
}

/** What the confirmation says about a worktree's uncommitted work, from the removal's first, non-forced attempt. */
export type RemovalOutcome =
  | { readonly type: "removed" }
  | { readonly type: "dirty"; readonly message: string }
  | { readonly type: "failed"; readonly message: string }

/* oxlint-disable anti-slop/no-unknown-parameters, anti-slop/no-runtime-typeof, anti-slop/require-safety-comment-for-type-assertion, anti-slop/no-conditional-empty-object-spread, anti-slop/no-unsafe-dictionary-type -- the error of a request is an opaque record; this function is where it is read */

/** The server's answer to `worktree.remove` with `force: false`: `forceRequired` means work would be lost. */
export function removalOutcome(error: unknown): RemovalOutcome {
  const data = typeof error === "object" && error !== null && "data" in error ? (error as { data?: unknown }).data : undefined

  const message =
    typeof data === "object" && data !== null && "message" in data && typeof (data as { message?: unknown }).message === "string"
      ? (data as { message: string }).message
      : error instanceof Error
        ? error.message
        : String(error)

  const forced = typeof data === "object" && data !== null && (data as { forceRequired?: unknown }).forceRequired === true

  return forced ? { type: "dirty", message } : { type: "failed", message }
}

/* oxlint-enable */
