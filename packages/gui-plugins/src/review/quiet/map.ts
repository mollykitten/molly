import type { FileDiffInfo } from "@opencode/client/promise"
import type { ChangeMode } from "../model"

/** One changed file as the Changes tab lists and heads it. */
export type QuietChangeFile = {
  path: string
  /** The last segment of the path; a folder keeps its trailing slash. */
  name: string
  /** The folders above the name, without a trailing slash; empty for a file at the top. */
  dir: string
  status: "added" | "deleted" | "modified"
  additions: number
  deletions: number
}

export type QuietChangeTotals = { files: number; additions: number; deletions: number }

export type QuietScope = { key: ChangeMode; label: string }

/** The shortest label each scope has in the toggle; the full sentence is its tooltip. */
const SCOPE_LABELS = {
  session: "quiet.scope.session",
  turn: "quiet.scope.turn",
  git: "quiet.scope.git",
  branch: "quiet.scope.branch",
} as const satisfies Record<ChangeMode, string>

export const scopeLabelKey = (mode: ChangeMode) => SCOPE_LABELS[mode]

/** The order the toggle shows its scopes in, whatever order the review offers them. */
const SCOPE_ORDER: readonly ChangeMode[] = ["session", "turn", "git", "branch"]

export function quietScopes(options: readonly ChangeMode[], label: (key: (typeof SCOPE_LABELS)[ChangeMode]) => string) {
  return SCOPE_ORDER.flatMap((mode): QuietScope[] => (options.includes(mode) ? [{ key: mode, label: label(SCOPE_LABELS[mode]) }] : []))
}

export function splitPath(path: string) {
  const folder = path.endsWith("/")
  const trimmed = folder ? path.slice(0, -1) : path
  const cut = trimmed.lastIndexOf("/")

  if (cut === -1) return { name: folder ? `${trimmed}/` : trimmed, dir: "" }

  return { name: `${trimmed.slice(cut + 1)}${folder ? "/" : ""}`, dir: trimmed.slice(0, cut) }
}

/** The files in the order a reader walks a project: folder by folder, a file's name within its folder. */
export function quietChangeFiles(diffs: readonly Pick<FileDiffInfo, "file" | "status" | "additions" | "deletions">[]) {
  return diffs
    .map((diff): QuietChangeFile => ({
      path: diff.file,
      ...splitPath(diff.file),
      status: diff.status,
      additions: diff.additions,
      deletions: diff.deletions,
    }))
    .toSorted((a, b) => a.dir.localeCompare(b.dir) || a.name.localeCompare(b.name))
}

export function quietChangeTotals(files: readonly QuietChangeFile[]): QuietChangeTotals {
  return files.reduce(
    (total, file) => ({ files: total.files + 1, additions: total.additions + file.additions, deletions: total.deletions + file.deletions }),
    { files: 0, additions: 0, deletions: 0 },
  )
}

/** A diff past this many changed lines starts folded: drawing it would stall the panel before the reader asked. */
export const LARGE_DIFF_LINES = 1500

export const isLargeChange = (file: Pick<QuietChangeFile, "additions" | "deletions">) =>
  file.additions + file.deletions > LARGE_DIFF_LINES

/** The status letter of the header, as git and the old tree gave it. */
const STATUS_LETTERS = { added: "A", deleted: "D", modified: "M" } as const satisfies Record<QuietChangeFile["status"], string>

export const statusLetter = (status: QuietChangeFile["status"]) => STATUS_LETTERS[status]
