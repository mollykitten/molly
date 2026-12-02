export * as View from "./view.js"

import { Engine } from "./engine.js"
import type { Home } from "./home.js"
import { Ledger } from "./ledger.js"
import { Lint } from "./lint.js"
import type { Learn } from "./rpc.js"

const descriptionOf = (content: string) => Lint.parse(content)?.data.description ?? ""

const startOfDay = (now: number) => {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)

  return day.getTime()
}

/**
 * The ledger entries a rollback has undone. A rollback that was itself rolled back undoes nothing, so the entries are
 * read newest first and only a rollback that still stands counts.
 */
function rolledBackEntries(entries: readonly Ledger.Entry[]) {
  const undone = new Set<string>()

  for (const entry of entries.toReversed()) {
    if (entry.rollbackOf && !undone.has(entry.id)) undone.add(entry.rollbackOf)
  }

  return undone
}

/** What the window shows about learning in one session: its pending candidates, and today's changes to the skills. */
export async function state(home: Home.Info, sessionID: string, now = Date.now()): Promise<Learn.State> {
  const [staged, entries, applied, rolledBack] = await Promise.all([
    Engine.list(home, "staged"),
    Ledger.read(home),
    Engine.list(home, "applied"),
    Engine.list(home, "rolled_back"),
  ])

  const mine = staged.filter((candidate) => candidate.evidence.some((item) => item.sessionID === sessionID))
  const summaries = new Map([...applied, ...rolledBack].map((candidate) => [candidate.ledgerEntry ?? "", descriptionOf(candidate.proposal.content)]))
  const undone = rolledBackEntries(entries)
  // A rollback restores the file as it was before the entry and drops every later change, so only the newest entry of a
  // file can be undone from here; older ones are reached with `/learn rollback`.
  const newest = new Map(entries.filter((entry) => entry.target !== "").map((entry) => [entry.target, entry.id]))
  const since = startOfDay(now)

  return {
    staged: mine.map((candidate) => ({
      id: candidate.id,
      name: candidate.name,
      kind: candidate.kind === "skill_create" ? "create" : "patch",
      summary: descriptionOf(candidate.proposal.content),
      content: candidate.proposal.content,
      why: candidate.why,
      source: candidate.source === "review" ? "review" : "assistant",
      flags: [...candidate.checks.scan, ...candidate.checks.lint.errors],
      created: candidate.created,
    })),
    today: entries
      .filter((entry) => entry.ts >= since)
      .flatMap((entry) => {
        if (entry.action !== "create" && entry.action !== "patch" && entry.action !== "delete") return []

        return [
          {
            entry: entry.id,
            name: entry.target.split("/")[1] ?? entry.target,
            action: entry.action,
            summary: summaries.get(entry.id) ?? "",
            ts: entry.ts,
            undoable: !undone.has(entry.id) && newest.get(entry.target) === entry.id,
            undone: undone.has(entry.id),
          },
        ]
      })
      .toReversed(),
  }
}
