// The view model of the Quiet inspector (screen 07). The view renders it; `map.ts` builds it from real data and the
// app's fixtures from the mockup's sample content.

export type Action = { label: string; onSelect?: () => void }

/** One linked repo, as a row of the inspector and of the header popover. `note` is set when it cannot be used yet. */
export type QuietRepo = {
  name: string
  role?: string
  branch?: string
  path: string
  note?: string
  /** Removes the link; absent where the host cannot run `/unlink`. */
  unlink?: { label: string; description: string; onSelect: () => void }
}

/** What links and unlinks a repo, shared by the popover and the inspector's section. */
export type QuietRepoControls = {
  /** "Link a repo"; absent where no folder can be picked. */
  link?: { label: string; onSelect: () => void }
  /** A command is running: every button is disabled. */
  busy?: boolean
  /** The server's refusal, or why nothing was sent, as it should be read. Stays until the next try. */
  error?: string
}

/** The header's "+2 repos" and the popover behind it. */
export type QuietReposModel = QuietRepoControls & {
  /** "+2 repos". */
  label: string
  title: string
  hint: string
  /** Something is linked but cannot be used: the chip is drawn in the warning color. */
  attention: boolean
  items: readonly QuietRepo[]
}

/** Where a linked session stands, in the six words the sub-sessions plugin uses. */
export type QuietLinkedStatus = "starting" | "working" | "idle" | "waiting" | "failed" | "stopped"

/** One session linked to this one: a sub-session it started, or the session that started it. */
export type QuietLinkedRow = {
  sessionID: string
  name: string
  title: string
  status: QuietLinkedStatus
  /** The status in words: "Working". */
  label: string
  branch?: string
  /** "PR #412". */
  pr?: string
  /** Opens the session. */
  onOpen?: () => void
}

/** Where a preview server stands, in the four words the preview plugin uses. */
export type QuietServerStatus = "starting" | "ready" | "exited" | "failed"

/** One preview server that runs, or one that just stopped. */
export type QuietServerRow = {
  id: string
  name: string
  /** `http://localhost:5173`, as the server built it. */
  url: string
  status: QuietServerStatus
  /** The state in words: "Running". */
  label: string
  /** "port 5173", and the exit code of a server that ended badly. */
  meta: string
  /** Opens it in the browser pane. */
  onOpen?: () => void
  /** Absent once it has ended. */
  onStop?: () => void
}

/** One server a launch file declares, as the approval card lists it: the command exactly as it will run. */
export type QuietServerCommand = { name: string; command: string; port: string; file: string; problem?: string }

export type QuietInspectorModel = {
  waiting?: {
    title: string
    items: readonly {
      ask: string
      /** Risk flags of a learned skill, shown under the ask. */
      flags?: readonly string[]
      primary: { label: string; onSelect?: () => void }
      secondary?: { label: string; onSelect?: () => void }
    }[]
  }
  changes?: {
    title: string
    link: { label: string; onSelect?: () => void }
    files: readonly { path: string; added?: number; removed?: number }[]
  }
  checks?: {
    title: string
    link: { label: string; onSelect?: () => void }
    items: readonly { name: string; state: "passed" | "pending"; note: string }[]
  }
  plan?: {
    title: string
    /** Accessible names of the tick marks. */
    labels: { done: string; notDone: string }
    items: readonly { text: string; done: boolean }[]
  }
  team?: {
    title: string
    link: { label: string; onSelect?: () => void }
    members: readonly { name: string; role: string; state: "waiting" | "done" | "idle"; label: string }[]
  }
  folders?: {
    title: string
    items: readonly QuietRepo[]
  }
  repos?: QuietRepoControls & {
    title: string
    items: readonly QuietRepo[]
    /** "No linked repos", set when the list is empty. */
    empty?: string
  }
  learned?: {
    /** "Learned" and the accent word "today". */
    title: readonly [string, string]
    items: readonly { name: string; summary: string; primary?: Action; secondary?: Action }[]
  }
  /**
   * The sessions linked to this one. A session that started others lists them (`items`, or `empty` once they are gone); a
   * session that another started shows who (`parent`). Absent for every session with no links, so an ordinary session
   * shows no trace of it.
   */
  linked?: {
    title: string
    parent?: { label: string; row: QuietLinkedRow }
    /** The sub-session's project and what it took from its parent's folders: label and value pairs, and what was left out. */
    setup?: { details: readonly { label: string; value: string }[]; skipped?: string }
    items: readonly QuietLinkedRow[]
    empty?: string
  }
  /**
   * The dev servers of the project's launch files. `approval` is set while the files wait for the person (never approved, or
   * edited since); nothing runs until then. Absent for a project with no launch file and nothing running.
   */
  servers?: {
    title: string
    /** The words of the two buttons of a row. */
    labels: { open: string; stop: string }
    approval?: {
      ask: string
      note: string
      commands: readonly QuietServerCommand[]
      approve: Action
    }
    /** What is wrong with the files, in the server's words. */
    problems: readonly string[]
    items: readonly QuietServerRow[]
    empty?: string
  }
  meter?: { percent: number; left: string; right: string }
}
