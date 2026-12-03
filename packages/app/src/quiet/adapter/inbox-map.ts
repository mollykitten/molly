import type { InboxEntry } from "../automations/model"

// The pure part of the inbox: which automation runs become results, and how results and waiting work are listed together.

export type RunObservation = {
  id: string
  name: string
  project: string
  runCount: number
  lastRunAt?: number
  lastOutcome?: "fired" | "late" | "skipped" | "disabled" | "failed" | "expired"
  lastOutput?: string
}

/** A result as the store takes it (`inbox.add` of the molly.board RPC). */
export type NewResult = { key: string; title: string; source: string; project: string; body: string; time: number }

export type StoredResult = NewResult & { id: string; read: boolean }

const TITLE_MAX = 90

const BODY_MAX = 200

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)

/**
 * The runs that finished since the cursor, as results for the inbox. A run that failed is not a result: it waits for the
 * person on the board. `key` is the automation and its run count, so seeing a run twice (after a restart, from two
 * windows) stores it once, and a dismissed one never comes back.
 */
export function runsToIngest(
  runs: readonly RunObservation[],
  cursor: number,
  words: { done: (name: string) => string; time: (ms: number) => string },
) {
  const items: NewResult[] = []
  let next = cursor

  for (const run of runs) {
    if (run.lastRunAt === undefined || run.lastRunAt <= cursor) continue

    next = Math.max(next, run.lastRunAt)

    if (run.lastOutcome !== "fired" && run.lastOutcome !== "late") continue

    // A shell run's output opens with its exit code; that line is not the result.
    const lines = (run.lastOutput ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !/^Exit code: \d+$/.test(line))

    items.push({
      key: `${run.id}:${run.runCount}`,
      title: clip(lines[0] ?? words.done(run.name), TITLE_MAX),
      source: `${run.name} · ${words.time(run.lastRunAt)}`,
      project: run.project,
      body: clip(lines.slice(1).join(" "), BODY_MAX),
      time: run.lastRunAt,
    })
  }

  return { items, cursor: next }
}

export type WaitingEntry = { key: string; title: string; source: string; body: string; open: () => void }

/** Waiting work first (it is the reason to open the inbox), then results, newest first. Unread results say "New". */
export function inboxEntries(input: {
  stored: readonly StoredResult[]
  waiting: readonly WaitingEntry[]
  words: { new: string; waiting: string }
  open: (item: StoredResult) => void
  dismiss: (item: StoredResult) => void
}): InboxEntry[] {
  const waiting = input.waiting.map(
    (item): InboxEntry => ({
      key: `waiting:${item.key}`,
      title: item.title,
      source: item.source,
      body: item.body,
      badge: { text: input.words.waiting, tone: "accent" },
      unread: true,
      open: item.open,
    }),
  )

  const results = input.stored
    .toSorted((a, b) => b.time - a.time)
    .map(
      (item): InboxEntry => ({
        key: item.id,
        title: item.title,
        source: item.source,
        body: item.body,
        badge: item.read ? undefined : { text: input.words.new, tone: "accent" },
        unread: !item.read,
        open: () => input.open(item),
        dismiss: () => input.dismiss(item),
      }),
    )

  return [...waiting, ...results]
}

/** How many entries count as new: the unread results and everything that waits. */
export const unreadCount = (entries: readonly InboxEntry[]) => entries.filter((entry) => entry.unread).length
