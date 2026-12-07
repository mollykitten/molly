import type { InboxModel } from "../automations/model"

// The Inbox screen: what waits for the person, what is at work, and what the automations brought. The pure part lives here, so
// the sorting, the grouping and the wording can be tested without a server.

/** What the screen reads about a session, from the shared session inbox (`createSessionInbox`). */
export type InboxSessionFact = {
  key: string
  title: string
  project: string
  status: "approval" | "input" | "working" | "failed" | "done" | "ready"
  /** When the ask came (waiting) or the turn started (working). */
  since?: number
  /** The session's last change; the time a row falls back to. */
  updated: number
  /** What it asks: the permission's subject or the question's title, one line. */
  ask?: string
  /** The steps done of its plan, as the sidebar shows them. */
  progress?: { done: number; total: number; live: boolean }
  archived?: boolean
}

/** A session's row on the screen. */
export type InboxSessionRow = {
  key: string
  title: string
  project: string
  /** "Needs approval", "Question", "Running": the badge after the title. */
  state: string
  tone: "warn" | "accent"
  /** What it asks, when it says. */
  ask?: string
  /** "5 minutes ago" for a waiting row, "for 18 min" for a running one. */
  time: string
  /** "3/6" and what it means, when the session has a plan with steps left. */
  progress?: { text: string; label: string }
  open: () => void
}

export type InboxScreenModel = {
  /** The sessions have not settled yet: an empty list would claim nothing needs the person. */
  loading: boolean
  waiting: readonly InboxSessionRow[]
  working: readonly InboxSessionRow[]
  /** The automations' results (the store of `QuietInbox`), or none where this machine keeps no store. */
  results?: InboxModel
}

export type InboxScreenWords = {
  approval: string
  input: string
  working: string
  ago: (ms: number) => string
  running: (ms: number) => string
  progress: (done: number, total: number, live: boolean) => string
}

const at = (fact: InboxSessionFact) => fact.since ?? fact.updated

/**
 * The sessions of the two lists. Waiting: those that ask (a permission or a question), the one that has waited longest first, as
 * a queue. Working: those at work, the one that started last first. A row keeps its place while it stays in its list: the order
 * reads the time it started waiting or working, not its last change, which moves with every streamed word. Archived sessions
 * are not listed.
 */
export function inboxSections(facts: readonly InboxSessionFact[]) {
  const listed = facts.filter((fact) => !fact.archived)

  const waiting = listed
    .filter((fact) => fact.status === "approval" || fact.status === "input")
    .toSorted((a, b) => at(a) - at(b) || a.key.localeCompare(b.key))

  const working = listed
    .filter((fact) => fact.status === "working")
    .toSorted((a, b) => at(b) - at(a) || a.key.localeCompare(b.key))

  return { waiting, working }
}

/** The rows of the screen in words, at `now`. */
export function inboxRows(
  facts: readonly InboxSessionFact[],
  now: number,
  words: InboxScreenWords,
  open: (key: string) => () => void,
) {
  const row = (fact: InboxSessionFact): InboxSessionRow => {
    const waiting = fact.status === "approval" || fact.status === "input"
    const elapsed = Math.max(0, now - at(fact))

    return {
      key: fact.key,
      title: fact.title,
      project: fact.project,
      state: fact.status === "approval" || fact.status === "input" ? words[fact.status] : words.working,
      tone: waiting ? "warn" : "accent",
      ask: waiting ? fact.ask || undefined : undefined,
      time: waiting ? words.ago(elapsed) : words.running(elapsed),
      progress: fact.progress
        ? {
            text: `${fact.progress.done}/${fact.progress.total}`,
            label: words.progress(fact.progress.done, fact.progress.total, fact.progress.live),
          }
        : undefined,
      open: open(fact.key),
    }
  }

  const sections = inboxSections(facts)

  return { waiting: sections.waiting.map(row), working: sections.working.map(row) }
}

/** Nothing on any list, once the lists have loaded: the screen says so once instead of three times. */
export function inboxQuiet(model: InboxScreenModel) {
  return !model.loading && model.waiting.length === 0 && model.working.length === 0 && !model.results?.items.length
}
