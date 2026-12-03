import type { JSX } from "solid-js"

// View models of the Quiet shell. The components take these and nothing else, so the same markup runs on real data
// (adapters in `adapter/`) and on the fixtures that seed the mockups' sample content (`fixture/`).

export type QuietScreen = "home" | "session" | "focus" | "settings" | "memory"

export type QuietMark = "active" | "waiting" | "none"

export type QuietSessionRow = { key: string; title: string; mark: QuietMark }

export type QuietNav =
  | {
      type: "home"
      projects: readonly { key: string; name: string; count: number }[]
      recent: readonly { key: string; title: string }[]
    }
  | { type: "groups"; groups: readonly { key: string; name: string; sessions: readonly QuietSessionRow[] }[] }
  | {
      type: "rail"
      active?: "new" | "sessions" | "memory"
      /** The five-button rail of the Memory screen: it adds Inbox and Automations. */
      full?: boolean
    }
  | { type: "settings"; items: readonly { key: string; label: string; active: boolean }[] }

export type QuietRailKey = "new" | "sessions" | "memory" | "inbox" | "automations"

export type QuietNavActions = {
  newSession: () => void
  openSession: (key: string) => void
  openProject: (key: string) => void
  rail: (key: QuietRailKey) => void
  settings: (key: string) => void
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
  | { type: "title"; text: string }
  /** A page of its own: the title, a muted suffix after it, and a note on the right ("Memory · Molly", "Last review 11:58"). */
  | { type: "page"; title: string; suffix: string; note?: string }
  | {
      type: "session"
      title: string
      project: string
      sandbox: boolean
      checks: QuietChecks
      mode: "chat" | "kanban"
      inspector: boolean
      /** Replaces the built-in sandbox and checks marks, e.g. the plugin slot of the header. */
      status?: JSX.Element
      onMode?: (mode: "chat" | "kanban") => void
      onInspector?: () => void
    }
