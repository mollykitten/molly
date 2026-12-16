// The view model of the Memory screen (mockup 10). The view renders it; `map.ts` builds it from `Learn.Overview` and the
// screen's own state, and the app's fixture spells the mockup's sample content out literally.

/** A text link or button of the screen. Without `onSelect` it is drawn and does nothing (the fixture). */
export type Link = {
  label: string
  /** Muted color: the second, quieter action of a row. */
  muted?: boolean
  onSelect?: () => void
}

/** An inline text editor: a textarea (or a one-line field) with its own actions and, after a refusal, one warning line. */
export type Editor = {
  /** Accessible name of the field. */
  label: string
  value: string
  /** The text is shown and cannot change (a locked skill). */
  readOnly?: boolean
  /** The text is still being fetched. */
  loading?: string
  /** One line instead of a textarea. */
  line?: boolean
  onInput?: (value: string) => void
  actions: readonly Link[]
}

export type CardModel = {
  key: string
  /** "Remember a skill", "Remember a fact". */
  heading: string
  /** The plugin the proposal came from, in the mono muted style. */
  origin: string
  /** The skill's name, or the store a fact would go to. */
  name: string
  body: string
  /** "From: Tunnel drops on network switch." Absent when nothing says where it came from. */
  from?: string
  /** Risk flags of the scan and the lint: a candidate with flags is read, not approved on sight. */
  flags?: string
  remember: Link
  edit: Link
  forget: Link
  editor?: Editor
  /** A refusal of the last action on this card. */
  warning?: string
}

export type Badge = { kind: "pinned" | "locked" | "new" | "rolled-back" | "archived" | "stale"; label: string }

export type SkillModel = {
  key: string
  name: string
  badge?: Badge
  /** "Project": the skill belongs to one project; shown next to the badge. */
  scope?: string
  description: string
  /** A rolled-back skill is drawn dimmed. */
  dim?: boolean
  /** "acme-kit · used 14 times". */
  usage?: string
  actions: readonly Link[]
  panel?: Editor
  warning?: string
}

export type FactModel = {
  key: string
  /** The store or project the fact lives in. */
  origin: string
  text: string
  from?: string
  actions: readonly Link[]
  editor?: Editor
  warning?: string
}

export type HistoryModel = {
  key: string
  /** "12:04", "Tue". */
  time: string
  text: string
  /** "Applied automatically": the change was made without the user's approval. */
  mark?: string
  /** A rollback row is drawn muted. */
  dim?: boolean
  action?: Link
  warning?: string
}

export type SettingsEditorModel = {
  model: { label: string; value: string; onInput?: (value: string) => void }
  cap: { label: string; value: string; onInput?: (value: string) => void }
  auto: { label: string; value: boolean; onToggle?: (value: boolean) => void }
  enabled: { label: string; value: boolean; onToggle?: (value: boolean) => void }
  actions: readonly Link[]
}

export type MemoryModel = {
  /** The top bar: "Memory · Molly" and "Last review 11:58". */
  topbar: { title: string; suffix: string; note?: string }
  heading: string
  /** The summary line, and the part of it (`accent`) drawn in the accent color. */
  summary: { text: string; accent?: string }
  tabs: { label: string; options: readonly { key: "skills" | "facts"; label: string; active: boolean; onSelect?: () => void }[] }
  /** One muted line instead of the sections: the learner is loading or not available. */
  message?: string
  waiting: { title: string; count: string; empty?: string; cards: readonly CardModel[] }
  /** The Skills tab. Absent while the Facts tab is open. */
  skills?: {
    title: string
    filters: readonly { label: string; active: boolean; onSelect?: () => void }[]
    empty?: string
    rows: readonly SkillModel[]
  }
  /** The Facts tab. */
  facts?: { title: string; empty?: string; rows: readonly FactModel[] }
  settings: {
    items: readonly { label: string; value: string; tabular?: boolean }[]
    change: Link
    editor?: SettingsEditorModel
    warning?: string
  }
  history: {
    title: string
    hint: string
    empty?: string
    rows: readonly HistoryModel[]
    footer: { text: string; restore?: Link }
    snapshots?: { label: string; items: readonly { key: string; label: string; action: Link }[] }
    warning?: string
  }
}
