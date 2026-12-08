import type { ApprovalRequest } from "@opencode/ui/approval-card"
import type { StateMarkName } from "@opencode/ui/state-mark"

/** One row of Changes. */
export type ChangeRow = { readonly file: string; readonly additions: number; readonly deletions: number }

/** One row of Team: who, in which role, and the state with its word. */
export type TeamRow = {
  readonly name: string
  readonly role: string
  readonly state: StateMarkName
  readonly word: "working" | "waiting" | "done" | "notCalled" | "ready" | "failed" | "unavailable"
}

/** One change to the learned skills made today. `entry` is the ledger entry an undo rolls back. */
export type LearnedRow = {
  readonly entry: string
  readonly name: string
  readonly summary: string
  readonly action: "create" | "patch" | "delete"
  readonly undoable: boolean
  readonly undone: boolean
}

/** One linked repo of the session: what the project file says and what the disk says. */
export type RepoRow = {
  readonly name: string
  readonly role?: string
  readonly branch?: string
  readonly path: string
  readonly state: "ok" | "missing" | "invalid" | "unapproved"
  readonly problem?: string
}

/** One folder a session works in: its own directory first, then the extra folders from its project's settings. */
export type FolderRow = {
  readonly name: string
  readonly path: string
  readonly branch?: string
  readonly main: boolean
}

/**
 * The parts of a session the inspector and the header show beyond Changes: what waits for the user, the checks,
 * the plan, the team, what was learned and the context meter. Each one is absent when its backend does not exist or
 * does not apply, and the view then leaves the section out.
 */
export type SessionChrome = {
  readonly sandbox?: "on" | "off"
  /** How the session answers a permission question (Manual, Accept edits, Plan, Auto, Bypass permissions); absent when the sandbox plugin does not answer. */
  readonly permission?: "manual" | "acceptEdits" | "plan" | "auto" | "bypass"
  /** The judge: `round` carries `round` and `of`, as in "Checks 2 of 3". Absent when the judge does not apply. */
  readonly checks?: { readonly state: "pending" | "running" | "passed" | "needs-you" | "round"; readonly round?: number; readonly of?: number }
  readonly waiting?: readonly ApprovalRequest[]
  readonly checkRows?: readonly { readonly name: string; readonly state: StateMarkName; readonly result: string }[]
  readonly plan?: readonly { readonly text: string; readonly done: boolean }[]
  readonly team?: readonly TeamRow[]
  readonly repos?: readonly RepoRow[]
  /** The folders of a session that got extra folders from its project's settings; absent for any other session. */
  readonly folders?: readonly FolderRow[]
  readonly learned?: readonly LearnedRow[]
  readonly context?: { readonly used: string; readonly limit: string; readonly cache: number; readonly cost: string; readonly share: number }
}
