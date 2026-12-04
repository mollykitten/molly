// The view model of "where does this session run" on the start screen: the project chip and the place chip with its
// popover. The component takes this and nothing else; `adapter.ts` builds it from the new-session workspace
// controller and `fixture.ts` seeds the Lab.

export type QuietPlaceMode = "folder" | "new" | "existing" | "environment"

export type QuietPlaceCopy = {
  /** "Run in" */
  title: string
  folder: string
  /** "New worktree" */
  fresh: string
  existing: string
  branchLabel: string
  /** The branch field's placeholder: the name comes from the task unless one is typed. */
  branchPlaceholder: string
  /** "From" */
  baseLabel: string
  /** "Current branch" */
  baseCurrent: string
  baseSearch: string
  baseEmpty: string
  baseLoading: string
  /** "No worktrees yet" */
  existingEmpty: string
  /** The reason a typed branch name is refused, by the problem; absent while the field is fine. */
  problem?: string
  /** The trigger's accessible name. */
  trigger: string
}

/** The environment picker inside the place popover: saved environments, and what to do with the current setup. */
export type QuietEnvironmentsModel = {
  /** "Environment" */
  title: string
  /** Local first, then the saved ones, the last one used first. */
  rows: readonly { id: string; name: string; hint: string; selected: boolean }[]
  onSelect: (id: string) => void
  /** What the chosen environment brings, in a line ("sota-client, kittencore, sing-box"); absent for Local. */
  summary?: string
  /** The chosen environment makes worktrees (and the person has not skipped them), so the branch name can be typed. */
  hasWorktree: boolean
  /** One line about the environment's worktree ("Worktree from dev") and the way to skip it for this session; absent when it has none. */
  worktree?: { label: string; skipped: boolean; toggle: string; onToggle: () => void }
  save: {
    label: string
    namePlaceholder: string
    /** Offered as the name when the field opens. */
    suggested: string
    confirm: string
    cancel: string
    busy: boolean
    error?: string
    onSave: (name: string) => void
  }
  manage: { label: string; onSelect: () => void }
  /** The popover opened: the host reads the list again. */
  onOpen?: () => void
}

export type QuietPlaceModel = {
  /** What the trigger shows: "Current folder", "New worktree", or the worktree's name. */
  label: string
  /** The branch checked out where the session will run, once known. */
  branch?: string
  mode: QuietPlaceMode
  copy: QuietPlaceCopy
  /** The branch of the project's own checkout, shown beside "Current folder". */
  folderBranch?: string
  /** The typed branch name of a new worktree; empty means "from the task". */
  newBranch: string
  /** The base of a new worktree; absent means the current branch. */
  base?: string
  existing: readonly { id: string; name: string; selected: boolean }[]
  /** Whether the "Run in" choices apply: a git project. Without it only the environments are offered. */
  runIn: boolean
  /** Absent where there is nothing to pick from (no server answer yet). */
  environments?: QuietEnvironmentsModel
  onFolder: () => void
  onNew: () => void
  onExisting: (id: string) => void
  onNewBranch: (name: string) => void
  /** The base list for a search text; `undefined` entries are never returned. */
  branches: (search: string, signal?: AbortSignal) => Promise<readonly string[]>
  onBase: (branch: string | undefined) => void
  /** Called when the popover closes, to give focus back to the composer. */
  onDone?: () => void
}

export type QuietLocationModel = {
  project: { name: string; onSelect: () => void }
  /** Absent for a project that is not a git repository: it has no places to choose from. */
  place?: QuietPlaceModel
}
