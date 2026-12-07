import type { JSX } from "solid-js"

// View models of the Quiet shell. The components take these and nothing else, so the same markup runs on real data
// (adapters in `adapter/`) and on the fixtures that seed the mockups' sample content (`fixture/`).

export type QuietScreen = "home" | "session" | "focus" | "settings" | "memory" | "board" | "automations"

/** The settings page on screen. The artboards differ in type size, padding and the top bar's gap, so the shell needs it. */
export type QuietSettingsPage = "appearance" | "models" | "usage" | "environments" | "providers" | "forges" | "extensions" | "shortcuts" | "safety" | "bench" | "about"

export type QuietMark = "active" | "waiting" | "none"

/** The state of a sub-session, as its sidebar dot draws it. */
export type QuietChildStatus = "working" | "idle" | "waiting" | "failed"

/** A sub-session nested under the session that started it. */
export type QuietChildRow = {
  key: string
  title: string
  status: QuietChildStatus
  /** It is the session on screen. */
  active?: boolean
  pr?: { number: number; url: string; state?: string; tone?: "ok" | "warn" | "bad" | "muted" | "accent"; mark?: string; label?: string }
  /** The worktree it runs in; absent in the project's own checkout. */
  place?: string
  progress?: QuietPlanProgress
}

/** Steps done of the steps in a session's plan, while the plan has any left. */
export type QuietPlanProgress = {
  done: number
  total: number
  /** The session is working or waits for the user. Otherwise the plan was left open (an interrupted turn) and shows muted. */
  live: boolean
}

export type QuietSessionRow = {
  key: string
  title: string
  mark: QuietMark
  /** `place` is the worktree a session runs in; absent in the project's own checkout. */
  place?: string
  progress?: QuietPlanProgress
  /** The pull request the session is tied to: its number and the tone of its state, CI and conflicts. */
  pr?: { number: number; state: string; tone: "ok" | "warn" | "bad" | "muted" | "accent"; label: string; mark?: string }
  /** The sub-sessions it started; a row without any is drawn as it always was. */
  children?: readonly QuietChildRow[]
  collapsed?: boolean
}

export type QuietRailKey = "new" | "sessions" | "memory" | "inbox" | "automations"

export type QuietNav =
  | {
      type: "home"
      projects: readonly { key: string; name: string; count: number }[]
      recent: readonly { key: string; title: string }[]
    }
  | { type: "groups"; groups: readonly { key: string; name: string; sessions: readonly QuietSessionRow[] }[] }
  | {
      type: "rail"
      active?: QuietRailKey
      /** The five-button rail of the Memory screen: it adds Inbox and Automations. */
      full?: boolean
    }
  /** No navigation at all: the board fills the window under the top bar. */
  | { type: "none" }
  | {
      type: "settings"
      items: readonly {
        key: string
        label: string
        active: boolean
        /** Indented under the item above. */
        indent?: boolean
        /** The way out of settings, set apart at the end. */
        back?: boolean
      }[]
    }


export type QuietNavActions = {
  newSession: () => void
  openSession: (key: string) => void
  openProject: (key: string) => void
  rail: (key: QuietRailKey) => void
  settings: (key: string) => void
  /** Folds or unfolds the sub-sessions under a session row. */
  toggleChildren?: (key: string) => void
  /** Opens a link (a pull request) outside the app. */
  openExternal?: (url: string) => void
}

export const noNavActions: QuietNavActions = {
  newSession() {},
  openSession() {},
  openProject() {},
  rail() {},
  settings() {},
}

export type QuietChecks = "pending" | "passed" | "none"

export type QuietTopbarModel =
  | { type: "label"; text: string }
  | {
      type: "title"
      text: string
      /** A muted tail after the title ("Settings · Safety"). With it the bar has no spacer at its end, as in screens 15 and 16. */
      suffix?: string
      action?: { label: string; onSelect: () => void }
    }
  /** The board (08): the Chat/Kanban segment alone, centered. */
  | { type: "board"; mode: "chat" | "kanban"; onMode?: (mode: "chat" | "kanban") => void }
  /** A page of its own: the title, a muted suffix after it, and a note on the right ("Memory · Molly", "Last review 11:58"). */
  | { type: "page"; title: string; suffix: string; note?: string }
  | {
      type: "session"
      title: string
      project: string
      /** The worktree the session runs in, with its branch once known; absent in the project's own checkout. */
      place?: { name: string; branch?: string }
      /** The branch and pull request of the session: a chip with a popover, built once by the session screen. Replaces `place`. */
      git?: JSX.Element
      /** The extra folders of the session's environment: how many, and their names for the tooltip. */
      folders?: { count: number; names: string }
      sandbox: boolean
      checks: QuietChecks
      mode: "chat" | "kanban"
      inspector: boolean
      /** Replaces the built-in sandbox and checks marks, e.g. the plugin slot of the header. */
      status?: JSX.Element
      onMode?: (mode: "chat" | "kanban") => void
      onInspector?: () => void
    }
