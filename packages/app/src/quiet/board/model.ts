// View models of the Quiet board (mockup 08). The component takes these and nothing else, so it runs on real data
// (`adapter/board.ts`) and on the artboard's sample content (`fixture/board.ts`).

/** How a card's state line reads: muted (not started, done), neutral busy, accent (it waits for you), warning, failure. */
export type BoardTone = "muted" | "busy" | "accent" | "warn" | "del"

export type BoardColumnId = "ideas" | "progress" | "waiting" | "review" | "done"

export type BoardCard = {
  key: string
  title: string
  /** `project · branch`, mono. */
  where: string
  /** The agent's question or the thing to approve, in the card. */
  ask?: string
  state: string
  tone: BoardTone
  /** Cost, time or size, mono, on the right of the state line. */
  meta: string
  /** The primary action of a waiting card; it acts through the same path as the inline approval card. */
  primary?: { label: string; onSelect: () => void }
  /** The secondary text action ("Open"). */
  open?: { label: string; onSelect: () => void }
  /** Finished work fades back. */
  dim?: boolean
  /** Opens the card's session when the title is activated. */
  onOpen?: () => void
}

export type BoardColumn = {
  id: BoardColumnId
  name: string
  /** The number of cards the column holds, which can be more than it shows. */
  count: number | string
  emphasis: "base" | "strong" | "muted"
  cards: readonly BoardCard[]
  /** Only Ideas takes quick-add. */
  quickAdd?: { label: string; placeholder: string; onAdd: (text: string) => void | Promise<void> }
}

export type BoardProject = { key: string; label: string; active: boolean }

export type BoardModel = {
  working: number
  waiting: number
  /** Formatted spend of the day, e.g. `$3.12`. */
  cost: string
  projects: readonly BoardProject[]
  columns: readonly BoardColumn[]
  onProject: (key: string) => void
  onNewTask: () => void
}
