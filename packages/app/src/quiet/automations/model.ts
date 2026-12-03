// View models of the automations screen and the inbox (mockup 14).
import type { BoardColumnId } from "../board/model"

export type AutomationStatusIcon = "run" | "idle" | "fail" | "pause"

export type AutomationAction = { key: string; label: string; muted?: boolean; onSelect: () => void }

export type AutomationRow = {
  key: string
  name: string
  /** `trigger · project`, mono. */
  where: string
  status: { icon: AutomationStatusIcon; tone: "busy" | "muted" | "del"; text: string }
  detail: string
  actions: readonly AutomationAction[]
}

/** A run as a card of the little board under the list: the same card the Kanban board draws, with a calendar glyph. */
export type AutomationRunCard = {
  key: string
  title: string
  where: string
  state: string
  tone: "busy" | "muted" | "del"
  icon?: "fail"
  meta: string
  primary?: { label: string; onSelect: () => void }
  open?: { label: string; onSelect: () => void }
}

export type AutomationRunColumn = {
  id: BoardColumnId
  name: string
  count: number
  emphasis: "base" | "strong"
  cards: readonly AutomationRunCard[]
}

export type InboxEntry = {
  key: string
  title: string
  /** `source · time`, mono. */
  source: string
  body: string
  /** A new result shows its label and a medium title; a read one fades. */
  badge?: { text: string; tone: "accent" | "muted" }
  unread: boolean
  open?: () => void
  dismiss?: () => void
}

export type AutomationsModel = {
  active: number
  paused: number
  /** "38 min": when the next run is due. */
  next?: string
  rows: readonly AutomationRow[]
  columns: readonly AutomationRunColumn[]
}

export type InboxModel = {
  unread: number
  items: readonly InboxEntry[]
  onDismissAll: () => void
}
