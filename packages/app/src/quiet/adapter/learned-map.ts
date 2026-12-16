import type { Learn } from "@molly/plugin-learn/rpc"

/** The line of an automatic change: what kind it was, what it says, and what it still offers. */
export type LearnedNotice = {
  readonly id: string
  /** When the change was applied; the line stands before the person's first message after it. */
  readonly time: number
  readonly label: string
  readonly text: string
  /** "Undone", or why the last Undo did not work. */
  readonly state?: string
  readonly undo?: { readonly label: string; readonly onSelect: () => void }
  readonly open: { readonly label: string; readonly onSelect: () => void }
}

const LABELS = {
  fact: "quiet.learned.fact",
  create: "quiet.learned.create",
  patch: "quiet.learned.patch",
  file: "quiet.learned.patch",
} as const

export function learnedNotices(input: {
  changes: readonly Learn.Applied[]
  failed: string | undefined
  t: (key: string) => string
  undo: (entry: string) => void
  open: () => void
}): LearnedNotice[] {
  return input.changes.map((change) => ({
    id: change.entry,
    time: change.ts,
    label: input.t(LABELS[change.kind]),
    text: change.file ? `${change.name} (${change.file})` : change.name,
    state: change.undone ? input.t("quiet.learned.undone") : input.failed === change.entry ? input.t("quiet.learned.failed") : undefined,
    undo: change.undoable && !change.undone ? { label: input.t("quiet.learned.undo"), onSelect: () => input.undo(change.entry) } : undefined,
    open: { label: input.t("quiet.learned.open"), onSelect: input.open },
  }))
}
