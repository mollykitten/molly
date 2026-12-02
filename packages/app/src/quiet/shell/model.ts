import type { JSX } from "solid-js"

// View models of the Quiet shell. The components take these and nothing else, so the same markup runs on real data
// (adapters in `adapter/`) and on the fixtures that seed the mockups' sample content (`fixture/`).

export type QuietScreen = "home" | "session" | "focus" | "settings"

/** The settings page on screen. The artboards differ in type size, padding and the top bar's gap, so the shell needs it. */
export type QuietSettingsPage = "appearance" | "safety" | "bench"

export type QuietMark = "active" | "waiting" | "none"

export type QuietSessionRow = { key: string; title: string; mark: QuietMark }

export type QuietNav =
  | {
      type: "home"
      projects: readonly { key: string; name: string; count: number }[]
      recent: readonly { key: string; title: string }[]
    }
  | { type: "groups"; groups: readonly { key: string; name: string; sessions: readonly QuietSessionRow[] }[] }
  | { type: "rail"; active?: "new" | "sessions" | "memory" }
  | {
      type: "settings"
      items: readonly { key: string; label: string; active: boolean; /** Indented under the item above. */ indent?: boolean; /** The way out of settings, set apart at the end. */ back?: boolean }[]
    }

export type QuietNavActions = {
  newSession: () => void
  openSession: (key: string) => void
  openProject: (key: string) => void
  rail: (key: "new" | "sessions" | "memory") => void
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
  | {
      type: "title"
      text: string
      /** A muted tail after the title ("Settings · Safety"). With it the bar has no spacer at its end, as in screens 15 and 16. */
      suffix?: string
    }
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
