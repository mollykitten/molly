// The view model of "where does this session run" on the start screen: one chip and its popover. The popover lists the
// recent projects, a way to choose any folder, and under the chosen project what this session takes of its settings: the
// worktree choice, the branch, the extra folders, and the ways to save them or open the project's settings. The component
// takes this and nothing else; `adapter.ts` builds it from the new-session controllers and `kit-places.lab.tsx` seeds the
// Lab.

export type QuietPlaceMode = "folder" | "new" | "existing" | "none"

export type QuietPlaceCopy = {
  /** "Where to work": the popover's heading and its accessible name. */
  title: string
  /** The trigger's accessible name. */
  trigger: string
  /** "Projects": the recent list's heading and accessible name. */
  recent: string
  /** "Search projects" */
  search: string
  /** "No projects found" */
  searchEmpty: string
  /** "Choose folder…" */
  browse: string
  /** "Worktree": the heading over the worktree choices. */
  worktree: string
  /** "No worktree": the session runs in the folder itself. */
  folder: string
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

/** One recent project. `clip` "start" cuts a path hint at its start, so the folders that tell rows apart stay visible. */
export type QuietRecentRow = { id: string; name: string; hint: string; clip?: "start" | "end"; selected: boolean }

/** What the session takes of its project's settings besides the worktree: the extra folders, and saving or editing them. */
export type QuietProjectModel = {
  /** "+2 folders": the heading of the extra folders; absent when the project has none. */
  foldersTitle?: string
  /** The project's extra folders; one left out is not kept for this session. Adding one is only done in the settings. */
  folders: readonly { path: string; name: string; kept: boolean; toggle: string; onToggle: () => void }[]
  save: {
    label: string
    busy: boolean
    /** The server's reason, when the last save was refused. */
    error?: string
    onSave: () => void
  }
  settings: { label: string; onOpen: () => void }
  /** The popover opened: the host reads the settings again. */
  onOpen?: () => void
}

export type QuietPlaceModel = {
  /** What the trigger shows: the project, the folder or the worktree. */
  label: string
  /** Beside the label, quieter: the branch, "new worktree", or "+2 folders" when the session keeps extra folders. */
  tail?: string
  mode: QuietPlaceMode
  copy: QuietPlaceCopy
  /** The projects this client knows, the latest session first; the draft's project is chosen. */
  recent: readonly QuietRecentRow[]
  onRecent: (id: string) => void
  /** Opens the folder dialog of the draft's server; the chosen folder becomes the place. */
  onBrowse: () => void
  /** The same for every other server that is ready, once more than one is listed. */
  elsewhere?: readonly { key: string; label: string; onBrowse: () => void }[]
  /** Whether the worktree choices apply: a git repository the server knows. */
  runIn: boolean
  /** The typed branch name of a new worktree; empty means "from the task". */
  newBranch: string
  /** The base of a new worktree; absent means the current branch. */
  base?: string
  existing: readonly { id: string; name: string; selected: boolean }[]
  /** The project part under the chosen project; absent before the server answers for project settings, or with no project. */
  project?: QuietProjectModel
  /** The session runs in the folder itself. */
  onFolder: () => void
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
