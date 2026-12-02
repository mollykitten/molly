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

/** What the window shows about learning in one session: its pending candidates, and today's changes to the skills. */
export async function state(home: Home.Info, sessionID: string, now = Date.now()): Promise<Learn.State> {
  const [staged, entries, applied] = await Promise.all([
    Engine.list(home, "staged"),
    Ledger.read(home),
    Engine.list(home, "applied"),
  ])

  const mine = staged.filter((candidate) => candidate.evidence.some((item) => item.sessionID === sessionID))
  const summaries = new Map(applied.map((candidate) => [candidate.ledgerEntry ?? "", descriptionOf(candidate.proposal.content)]))
  const undone = new Set(entries.flatMap((entry) => (entry.rollbackOf ? [entry.rollbackOf] : [])))
  const since = startOfDay(now)

  return {
    staged: mine.map((candidate) => ({
      id: candidate.id,
      name: candidate.name,
      kind: candidate.kind === "skill_create" ? "create" : "patch",
      summary: descriptionOf(candidate.proposal.content),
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
            undoable: !undone.has(entry.id),
          },
        ]
      })
      .toReversed(),
  }
}
