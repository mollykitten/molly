import type { JSX } from "solid-js"

// View models of the Quiet shell. The components take these and nothing else, so the same markup runs on real data
// (adapters in `adapter/`) and on the fixtures that seed the mockups' sample content (`fixture/`).

export type QuietScreen = "home" | "session" | "focus" | "settings" | "memory" | "board" | "automations" | "inbox"

/** The settings page on screen. The artboards differ in type size, padding and the top bar's gap, so the shell needs it. */
export type QuietSettingsPage = "appearance" | "models" | "usage" | "projects" | "providers" | "servers" | "forges" | "extensions" | "shortcuts" | "safety" | "bench" | "about"

/**
 * What a session's dot says, the first that is true: it asks the user (`waiting`), it failed (`failed`), it works (`working`,
 * breathing), it is the one on screen (`active`), it finished while nobody looked (`done`). Otherwise `none`.
 */
export type QuietMark = "active" | "waiting" | "working" | "failed" | "done" | "none"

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
  /** Something is new since the person looked (a finished turn, or their own mark): the title is heavier and a dot ends the row. */
  unread?: boolean
  /** In the Pinned section; the menu offers "Unpin". */
  pinned?: boolean
  /** The key of the section it sits in (the menu offers "Remove from section"). */
  section?: string
  /** The server it lives on: a session moves only to the sections of its own server. */
  server?: string
  /** The server's name on a pinned row of another computer; other groups say it in their heading. */
  host?: string
  /** In select mode: chosen. */
  selected?: boolean
  /** The sidebar file names this session (a pin, a section) and the server has none: the row says so and offers to let it go. */
  missing?: boolean
}

/**
 * A group of rows under a heading. `project` is what the sidebar always had; `pinned` is the person's pins, first; `section` is a
 * named group the person made (it renames, folds and is removed from its menu).
 */
export type QuietNavGroup = {
  key: string
  name: string
  /** The server a section lives on, when it is not this computer and several are listed; a project's `name` carries its own. */
  host?: string
  sessions: readonly QuietSessionRow[]
  kind?: "pinned" | "section" | "project"
  /** Folded: the rows are hidden and the heading shows their count. */
  collapsed?: boolean
  /** How many rows the group holds; `sessions` may show fewer. */
  total?: number
  /** Rows behind "Show N more". With `expanded` the button says "Show less". */
  hidden?: number
  expanded?: boolean
}

export type QuietSearchRow = {
  /** The session (the sidebar's row key), and the message to land on; absent for a match in the title. */
  key: string
  messageID?: string
  title: string
  titleRanges: readonly (readonly [number, number])[]
  snippet?: string
  snippetRanges?: readonly (readonly [number, number])[]
  /** The project's name and when the match is from. */
  project: string
  time: number
  archived: boolean
  /** Its unarchive is on its way. */
  busy?: boolean
}

/**
 * What the search field shows. `idle` has no query; `searching` is waiting for an answer (the last results stay until it comes);
 * `building` means the index is still reading history (`progress` 0 to 1); `off` means this server has no index.
 */
export type QuietSearch = {
  query: string
  status: "idle" | "searching" | "ready" | "building" | "off" | "failed"
  progress?: number
  results: readonly QuietSearchRow[]
  /** There may be more sessions that match than are listed. */
  truncated: boolean
}

export type QuietSection = { key: string; name: string; server: string }

/**
 * An archived session in the Archive section: its row key (server and id), its project's name, when it was archived, and
 * whether its unarchive is on its way.
 */
export type QuietArchiveRow = { key: string; title: string; project: string; archived: number; busy?: boolean }

/** The Archive section at the foot of the list: folded, or open with its rows and the note in their place. */
export type QuietArchive = { open: boolean; rows: readonly QuietArchiveRow[]; note?: "loading" | "empty" | "failed" }

/**
 * The places of the app beside the sessions, in the sidebar's order: what waits on the person, the scheduled work, what Molly
 * learned, and the board of all the work.
 */
export type QuietPlace = "inbox" | "automations" | "memory" | "kanban"

/** The places in the sidebar: the one on screen, and how many sessions wait on the person (Inbox's count). */
/** `waiting`: the sessions that wait on the person; `running`: those at work. The strip counts both on Inbox. */
export type QuietPlaces = { active?: QuietPlace; waiting: number; running?: number }

/**
 * The sidebar's fold: `folded` shows the strip, `over` lays the open sidebar over the page (a window too narrow to keep it
 * open), `still` skips the easing (a change from the keyboard). `onToggle` is the fold button, `onClose` leaves `over`.
 */
export type QuietFold = { folded: boolean; over: boolean; still: boolean; onToggle: () => void; onClose: () => void }

export const openFold: QuietFold = { folded: false, over: false, still: false, onToggle() {}, onClose() {} }

/**
 * The open sidebar's width (px) and its handle: `onResize` on every move of a drag and on each key, `onResizeEnd` when the
 * width is settled (kept), `onReset` back to the default.
 */
export type QuietNavWidth = {
  width: number
  onResize: (width: number) => void
  onResizeEnd: () => void
  onReset: () => void
}

export type QuietNav =
  | {
      type: "groups"
      groups: readonly QuietNavGroup[]
      /** The sidebar of many sessions. Without these the sidebar is the plain list it always was. */
      search?: QuietSearch
      /** The sections a session can move to, in their order. */
      sections?: readonly QuietSection[]
      /**
       * Select mode: rows are checkboxes and a bar offers what to do with the chosen ones. `pinned` is whether all of them are pinned
       * (the bar then offers "Unpin"); `server` is the one server they are all on, whose sections the bar can move them to.
       */
      selecting?: { count: number; pinned: boolean; server?: string }
      /** The archived sessions, under the groups; absent where nothing can be unarchived. */
      archive?: QuietArchive
    }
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

/** The one sidebar's content: the sessions, grouped. */
export type QuietAppNav = Extract<QuietNav, { type: "groups" }>

/** The list of the Settings pages, the column inside the Settings page area. */
export type QuietPagesNav = Extract<QuietNav, { type: "settings" }>

/** What the sidebar of many sessions can do. Every row is named by its `key`, a section by its `key` (server and id). */
export type QuietSidebarActions = {
  setQuery: (query: string) => void
  openResult: (row: QuietSearchRow) => void
  /** Folds or unfolds a group (a section's fold is kept on the server, a project's in this window). */
  toggleGroup: (key: string) => void
  /** "Show N more" and "Show less". */
  expandGroup: (key: string) => void
  pin: (key: string, pinned: boolean) => void
  unread: (key: string, unread: boolean) => void
  /** Puts a session in a section, or in none. */
  move: (key: string, section: string | undefined) => void
  archive: (key: string) => void
  /** Brings an archived session back (a search result's or an Archive row's key): it returns to its project. */
  unarchive: (key: string) => void
  /** Folds or unfolds the Archive section. */
  toggleArchive: () => void
  createSection: (name: string) => void
  renameSection: (key: string, name: string) => void
  removeSection: (key: string) => void
  /** Select mode. */
  select: {
    start: () => void
    cancel: () => void
    toggle: (key: string) => void
    pin: () => void
    move: (section: string | undefined) => void
    archive: () => void
  }
}

export type QuietNavActions = {
  newSession: () => void
  openSession: (key: string) => void
  /** A new session in a project: `key` is a project group's (`server`, newline, project id). */
  openProject: (key: string) => void
  place: (key: QuietPlace) => void
  settings: (key: string) => void
  /** Folds or unfolds the sub-sessions under a session row. */
  toggleChildren?: (key: string) => void
  /** Opens a link (a pull request) outside the app. */
  openExternal?: (url: string) => void
  sidebar?: QuietSidebarActions
}

export const noNavActions: QuietNavActions = {
  newSession() {},
  openSession() {},
  openProject() {},
  place() {},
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
      /** The extra folders the session got from its project's settings: how many, and their names for the tooltip. */
      folders?: { count: number; names: string }
      sandbox: boolean
      checks: QuietChecks
      inspector: boolean
      /** Replaces the built-in sandbox and checks marks, e.g. the plugin slot of the header. */
      status?: JSX.Element
      onInspector?: () => void
    }
