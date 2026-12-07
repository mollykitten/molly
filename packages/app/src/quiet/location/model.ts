// The view model of "where does this session run" on the start screen: one chip and its popover. The popover lists the
// recent folders and repositories, a way to choose any folder, the worktree choices of the chosen repository and the saved
// environments. The component takes this and nothing else; `adapter.ts` builds it from the new-session controllers and
// `kit-places.lab.tsx` seeds the Lab.

export type QuietPlaceMode = "folder" | "new" | "existing" | "environment" | "none"

export type QuietPlaceCopy = {
  /** "Where to work": the popover's heading and its accessible name. */
  title: string
  /** The trigger's accessible name. */
  trigger: string
  /** "Recent folders": the recent list's accessible name. */
  recent: string
  /** "Search folders" */
  search: string
  /** "No folders found" */
  searchEmpty: string
  /** "Choose folder…" */
  browse: string
  /** "Worktree": the heading over the worktree choices. */
  worktree: string
  /** "New worktree" */
  fresh: string
  existing: string
  /** "No worktrees yet" */
  existingEmpty: string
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
  /** The reason a typed branch name is refused, by the problem; absent while the field is fine. */
  problem?: string
}

/** One recent folder or worktree. */
/** `clip` "start" cuts a path hint at its start, so the folders that tell rows apart stay visible. */
export type QuietRecentRow = { id: string; name: string; hint: string; clip?: "start" | "end"; selected: boolean }

/** The saved environments at the foot of the popover, what the chosen one brings, and what to do with the current setup. */
export type QuietEnvironmentsModel = {
  /** "Environments" */
  title: string
  /** The saved ones, the last one used first; the hint names the repository of the main folder. */
  rows: readonly { id: string; name: string; hint: string; selected: boolean }[]
  onSelect: (id: string) => void
  /** The chosen environment's folders, each with its repository when that is named otherwise; absent while none is chosen. */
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
  /** What the trigger shows: the folder, the worktree or the environment. */
  label: string
  /** Beside the label, quieter: the branch, "new worktree", or an environment's repository. */
  tail?: string
  mode: QuietPlaceMode
  copy: QuietPlaceCopy
  /** The projects this client knows and their worktrees, used first; the row of the place the session runs in is chosen. */
  recent: readonly QuietRecentRow[]
  onRecent: (id: string) => void
  /** Opens the system's folder dialog; the chosen folder becomes the place. */
  onBrowse: () => void
  /** Whether the worktree choices apply: a git repository the server knows. */
  runIn: boolean
  /** The typed branch name of a new worktree; empty means "from the task". */
  newBranch: string
  /** The base of a new worktree; absent means the current branch. */
  base?: string
  existing: readonly { id: string; name: string; selected: boolean }[]
  /** Absent where there is nothing to pick from (no server answer yet). */
  environments?: QuietEnvironmentsModel
  onNew: () => void
  onExisting: (id: string) => void
  onNewBranch: (name: string) => void
  /** The base list for a search text. */
  branches: (search: string, signal?: AbortSignal) => Promise<readonly string[]>
  onBase: (branch: string | undefined) => void
  /** Called when the popover closes, to give focus back to the composer. */
  onDone?: () => void
  /** True while a command (the project search key) asks for the popover; the popover takes it with `onOpenRequest`. */
  openRequested?: boolean
  onOpenRequest?: () => void
}
