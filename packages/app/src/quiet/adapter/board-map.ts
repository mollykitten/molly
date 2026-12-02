import type { BoardCard, BoardColumn, BoardColumnId, BoardTone } from "../board/model"

// The pure part of the board: which column a session, an automation or an idea belongs to, and the card each becomes.
// The reactive adapter (`board.ts`) gathers the inputs from the app's data and the actions; nothing here reads the app.

/** What a session does for the person, from `createSessionInbox`. */
export type BoardStatus = "approval" | "input" | "working" | "failed" | "done" | "ready"

/** Sessions nothing happened in for this long leave Done. */
export const DONE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/** Done keeps the newest finished work only; the count still says how many there are. */
export const DONE_LIMIT = 12

/** `metadata.review` of a session: set by whatever opens a merge request or pull request for the work. */
export type BoardReview = { label: string; comments?: number; added?: number; removed?: number }

export type BoardSessionInput = {
  key: string
  title: string
  project: string
  projectKey: string
  branch?: string
  /** The session runs in its own worktree: an executor. */
  worktree: boolean
  status: BoardStatus
  outcome?: "succeeded" | "failed" | "interrupted"
  /** The judge parked the session: the work needs the person's decision. */
  judge?: "needs_user"
  review?: BoardReview
  cost: number
  /** When the running turn started. */
  since?: number
  updated: number
  /** What the person has to decide: the command of a permission, or the title of a question. */
  ask?: string
}

/** The column of a session, or none when it is not work on the board (a read conversation, an old finished one). */
export function columnOf(input: BoardSessionInput, now: number): BoardColumnId | undefined {
  // Anything that stops for the person goes to Waiting for you first, whatever else is true of the session.
  if (input.status === "approval" || input.status === "input" || input.status === "failed") return "waiting"

  if (input.judge === "needs_user") return "waiting"

  if (input.status === "working") return "progress"

  if (input.review) return "review"

  // Finished and not looked at yet: it is the result of the work the person asked for.
  if (input.status === "done") return "done"

  // Read and idle: only an executor, or a run that succeeded recently, still counts as finished work.
  if (input.outcome === "succeeded" && input.worktree && now - input.updated <= DONE_WINDOW_MS) return "done"

  return undefined
}

export type BoardAutomationInput = {
  key: string
  name: string
  project: string
  projectKey: string
  /** `every Fri 17:00`. */
  trigger: string
  state: "scheduled" | "running" | "failed" | "paused"
  /** "Fri": when the next run is due, for the card's state line. */
  next?: string
  /** When a running turn started. */
  since?: number
}

export type BoardIdeaInput = { key: string; title: string; project: string; projectKey: string }

/** The words of the cards. The adapter fills them from i18n; the tests pass their own. */
export type BoardWords = {
  idea: string
  open: string
  /** The failed automation's primary action: start a session that fixes it. */
  fix: string
  running: string
  scheduled: (next: string) => string
  automationFailed: string
  needsApproval: string
  question: string
  judge: string
  failed: string
  review: string
  reviewComments: (count: number) => string
  done: string
  cost: (value: number) => string
  duration: (ms: number) => string
  ago: (ms: number) => string
}

const where = (project: string, branch?: string) => (branch ? `${project} · ${branch}` : project)

const meta = (review: BoardReview | undefined, fallback: string) =>
  review?.added !== undefined || review?.removed !== undefined
    ? `+${review.added ?? 0} −${review.removed ?? 0}`
    : fallback

function waitingState(input: BoardSessionInput, words: BoardWords) {
  switch (input.status) {
    case "approval":
      return words.needsApproval
    case "input":
      return words.question
    case "failed":
      return words.failed
    default:
      return words.judge
  }
}

export type BoardCardActions = {
  open: (key: string) => (() => void) | undefined
  /** The primary action of a waiting session: the approval path of the inline card, or opening the session. */
  primary: (key: string) => { label: string; onSelect: () => void } | undefined
}

/** The card of a session in the given column. */
export function sessionCard(
  input: BoardSessionInput,
  column: BoardColumnId,
  words: BoardWords,
  now: number,
  actions: BoardCardActions,
): BoardCard {
  const open = actions.open(input.key)
  const openText = open ? { label: words.open, onSelect: open } : undefined
  const base = { key: input.key, title: input.title, where: where(input.project, input.branch), onOpen: open }

  if (column === "waiting") {
    const state = waitingState(input, words)

    const tone: BoardTone = input.status === "failed" ? "del" : "accent"

    return {
      ...base,
      ask: input.ask,
      state,
      tone,
      meta: words.cost(input.cost),
      primary: actions.primary(input.key),
      open: openText,
    }
  }

  if (column === "progress") {
    return {
      ...base,
      state: words.running,
      tone: "busy",
      meta: input.since === undefined ? "" : words.duration(Math.max(0, now - input.since)),
    }
  }

  if (column === "review") {
    const comments = input.review?.comments

    return {
      ...base,
      where: where(input.project, input.review?.label ?? input.branch),
      state: comments ? words.reviewComments(comments) : words.review,
      tone: "muted",
      meta: meta(input.review, words.cost(input.cost)),
    }
  }

  return { ...base, state: words.done, tone: "muted", meta: words.ago(Math.max(0, now - input.updated)), dim: true }
}

export function automationCard(
  input: BoardAutomationInput,
  words: BoardWords,
  now: number,
  handlers: { open?: () => void; fix?: () => void },
): { column: BoardColumnId; card: BoardCard } | undefined {
  const open = handlers.open
  const base = { key: `automation:${input.key}`, title: input.name, where: input.project, onOpen: open }

  if (input.state === "running") {
    return {
      column: "progress",
      card: {
        ...base,
        state: words.running,
        tone: "busy",
        meta: input.since === undefined ? "" : words.duration(Math.max(0, now - input.since)),
      },
    }
  }

  if (input.state === "failed") {
    return {
      column: "waiting",
      card: {
        ...base,
        state: words.automationFailed,
        tone: "del",
        meta: "",
        primary: handlers.fix ? { label: words.fix, onSelect: handlers.fix } : undefined,
        open: open ? { label: words.open, onSelect: open } : undefined,
      },
    }
  }

  // A paused automation is not planned work.
  if (input.state === "paused") return undefined

  return { column: "ideas", card: { ...base, state: words.scheduled(input.next ?? ""), tone: "muted", meta: input.trigger } }
}

export type BoardInputs = {
  sessions: readonly BoardSessionInput[]
  automations: readonly BoardAutomationInput[]
  ideas: readonly BoardIdeaInput[]
  /** The project tab: `undefined` is All. */
  project?: string
  /** Start of the day: the cost counts sessions that were active since then. */
  today?: number
}

export type BoardColumns = {
  columns: Record<BoardColumnId, { cards: BoardCard[]; count: number }>
  working: number
  waiting: number
  cost: number
}

const order: BoardColumnId[] = ["ideas", "progress", "waiting", "review", "done"]

/** Fills the five columns. Order inside a column: waiting oldest first, the rest newest first. */
export function buildColumns(
  inputs: BoardInputs,
  words: BoardWords,
  now: number,
  actions: BoardCardActions & {
    openAutomation: (key: string) => (() => void) | undefined
    fixAutomation: (key: string) => (() => void) | undefined
  },
): BoardColumns {
  const keep = (projectKey: string) => !inputs.project || inputs.project === projectKey
  const empty = (): BoardColumns["columns"][BoardColumnId] => ({ cards: [], count: 0 })
  const columns: BoardColumns["columns"] = { ideas: empty(), progress: empty(), waiting: empty(), review: empty(), done: empty() }

  const placed = inputs.sessions
    .filter((session) => keep(session.projectKey))
    .flatMap((session) => {
      const column = columnOf(session, now)

      return column ? [{ session, column }] : []
    })

  for (const id of order) {
    // Waiting for you is oldest first (it has waited longest); the rest are newest first.
    const inColumn = placed
      .filter((item) => item.column === id)
      .toSorted((a, b) => (id === "waiting" ? a.session.updated - b.session.updated : b.session.updated - a.session.updated))

    const target = columns[id]

    target.count = inColumn.length
    target.cards = inColumn.slice(0, id === "done" ? DONE_LIMIT : inColumn.length).map((item) => sessionCard(item.session, id, words, now, actions))
  }

  for (const automation of inputs.automations.filter((item) => keep(item.projectKey))) {
    const made = automationCard(automation, words, now, {
      open: actions.openAutomation(automation.key),
      fix: actions.fixAutomation(automation.key),
    })

    if (!made) continue
    columns[made.column].cards.push(made.card)
    columns[made.column].count += 1
  }

  for (const idea of inputs.ideas.filter((item) => keep(item.projectKey))) {
    columns.ideas.cards.push({ key: `idea:${idea.key}`, title: idea.title, where: idea.project, state: words.idea, tone: "muted", meta: "" })
    columns.ideas.count += 1
  }

  return {
    columns,
    working: columns.progress.count,
    waiting: columns.waiting.count,
    cost: inputs.sessions
      .filter((session) => keep(session.projectKey) && session.updated >= (inputs.today ?? 0))
      .reduce((sum, session) => sum + session.cost, 0),
  }
}

/** The five columns in the order of the board. */
export function toBoardColumns(
  built: BoardColumns,
  names: Record<BoardColumnId, string>,
  quickAdd: BoardColumn["quickAdd"],
): BoardColumn[] {
  const emphasis: Record<BoardColumnId, BoardColumn["emphasis"]> = {
    ideas: "base",
    progress: "base",
    waiting: "strong",
    review: "base",
    done: "muted",
  }

  return order.map((id) => ({
    id,
    name: names[id],
    count: built.columns[id].count,
    emphasis: emphasis[id],
    cards: built.columns[id].cards,
    quickAdd: id === "ideas" ? quickAdd : undefined,
  }))
}
