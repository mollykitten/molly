export * as View from "./view.js"

import { Engine } from "./engine.js"
import type { Home } from "./home.js"
import { Ledger } from "./ledger.js"
import { Lint } from "./lint.js"
import { Memory } from "./memory.js"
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
      kind: candidate.fact ? "fact" : candidate.kind === "skill_create" ? "create" : "patch",
      summary: candidate.fact ? candidate.fact.text : descriptionOf(candidate.proposal.content),
      content: candidate.fact ? candidate.fact.text : candidate.proposal.content,
      why: candidate.why,
      source: candidate.source === "review" ? "review" : "assistant",
      flags: [...candidate.checks.scan, ...candidate.checks.lint.errors],
      created: candidate.created,
    })),
    today: entries
      .filter((entry) => entry.ts >= since)
      .flatMap((entry) => {
        if (entry.action !== "create" && entry.action !== "patch" && entry.action !== "delete") return []
        // Today's list is of skills; facts show on the Memory screen.
        if (!Engine.skillOf(entry.target)) return []

        return [
          {
            entry: entry.id,
            name: Engine.skillOf(entry.target) ?? entry.target,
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

// --- the Memory screen ---------------------------------------------------------------------------------------------

const WEEK = 7 * 86_400_000
const HISTORY = 40

/** Session titles by ID, for the sources the screen names. A session that is gone has none. */
export type Titles = (ids: readonly string[]) => Promise<Record<string, string | undefined>>

const sessionIDs = (candidates: readonly Engine.Candidate[]) => [
  ...new Set(candidates.flatMap((candidate) => candidate.evidence.flatMap((item) => (item.sessionID ? [item.sessionID] : [])))),
]

const sources = (candidates: readonly Engine.Candidate[], titles: Record<string, string | undefined>): Learn.Source[] =>
  sessionIDs(candidates).map((id) => (titles[id] ? { id, title: titles[id] } : { id }))

/**
 * Everything the Memory screen shows: what waits for a decision, the learned skills and facts with the sessions they came
 * from, the ledger as a timeline with what each row can undo, the snapshots and the review settings. Read only.
 */
export async function overview(
  home: Home.Info,
  options: { env: Readonly<Record<string, string | undefined>>; titles: Titles; now?: number },
): Promise<Learn.Overview> {
  const now = options.now ?? Date.now()
  const [staged, applied, rolledBack, entries, skills, flags, usage, facts, snapshots, config, used, review] = await Promise.all([
    Engine.list(home, "staged"),
    Engine.list(home, "applied"),
    Engine.list(home, "rolled_back"),
    Ledger.read(home),
    Engine.skills(home),
    Engine.flags(home),
    Engine.usage(home),
    Memory.all(home),
    Ledger.snapshots(home),
    Engine.config(home),
    Engine.used(home, now),
    Engine.reviewState(home),
  ])
  const titles = await options.titles(sessionIDs([...staged, ...applied, ...rolledBack]))
  const undone = rolledBackEntries(entries)
  const newest = new Map(entries.filter((entry) => entry.target !== "").map((entry) => [entry.target, entry]))
  const fileEntries = entries.filter((entry) => entry.target !== "" && ["create", "patch", "delete", "rollback", "restore"].includes(entry.action))
  const firstSeen = (target: string) => fileEntries.find((entry) => entry.target === target && entry.before === null)?.ts
  const lastChange = (target: string) => fileEntries.findLast((entry) => entry.target === target)?.ts ?? 0

  const learnedFrom = (name: string) => [...applied, ...rolledBack].filter((candidate) => !candidate.fact && candidate.name === name)

  const live: Learn.SkillRow[] = skills.map((skill) => {
    const target = `skills/${skill.name}/SKILL.md`
    const from = learnedFrom(skill.name)
    const project = from.findLast((candidate) => candidate.project)?.project
    return {
      name: skill.name,
      description: skill.description,
      ...(project ? { project } : {}),
      uses: usage[skill.name]?.uses ?? 0,
      pinned: Boolean(flags[skill.name]?.pinned),
      locked: Boolean(flags[skill.name]?.locked),
      isNew: (firstSeen(target) ?? 0) >= now - WEEK,
      rolledBack: false,
      sessions: sources(from, titles),
    }
  })
  live.sort((a, b) => lastChange(`skills/${b.name}/SKILL.md`) - lastChange(`skills/${a.name}/SKILL.md`))

  // A skill whose newest change is a rollback that left no file: shown until it is restored or dismissed. The rollback
  // entry's `before` is the text it removed, so the description comes from there.
  const present = new Set(skills.map((skill) => skill.name))
  const gone: Learn.SkillRow[] = await Promise.all(
    [...newest.values()]
      .filter((entry) => {
        const name = Engine.skillOf(entry.target)
        return name && !present.has(name) && !flags[name]?.hidden && entry.action === "rollback" && entry.after === null && !undone.has(entry.id)
      })
      .map(async (entry) => {
        const name = Engine.skillOf(entry.target)!
        const from = learnedFrom(name)
        const project = from.findLast((candidate) => candidate.project)?.project
        const text = entry.before ? await Ledger.getBlob(home, entry.before) : undefined
        return {
          name,
          description: text ? descriptionOf(text) : "",
          ...(project ? { project } : {}),
          uses: usage[name]?.uses ?? 0,
          pinned: false,
          locked: false,
          isNew: false,
          rolledBack: true,
          restore: entry.id,
          sessions: sources(from, titles),
        }
      }),
  )

  const factRows: Learn.FactRow[] = facts.flatMap((entry) =>
    entry.facts.map((text) => ({
      store: entry.place.store,
      ...(entry.place.project ? { project: Memory.projectName(entry.place.project), projectKey: entry.place.project } : {}),
      text,
      sessions: sources(
        applied.filter((candidate) => candidate.fact && Memory.sameFact(candidate.fact.text, text)),
        titles,
      ),
    })),
  )

  const history: Learn.HistoryRow[] = entries
    .filter((entry) => ["create", "patch", "delete", "rollback", "restore", "pin", "unpin", "lock", "unlock"].includes(entry.action))
    .toReversed()
    .slice(0, HISTORY)
    .flatMap((entry): Learn.HistoryRow[] => {
      const flag = ["pin", "unpin", "lock", "unlock"].includes(entry.action)
      const place = Memory.placeOf(entry.target)
      const skill = Engine.skillOf(entry.target)
      if (!flag && !skill && !place) return []
      const subject = place ? "fact" : "skill"
      const name = flag ? (entry.note ?? "") : place ? (place.project ? Memory.projectName(place.project) : place.store) : (skill ?? "")
      const open = !flag && !undone.has(entry.id) && newest.get(entry.target)?.id === entry.id
      return [
        {
          entry: entry.id,
          ts: entry.ts,
          action: entry.action as Learn.HistoryRow["action"],
          subject,
          name,
          actor: entry.actor,
          mode: open ? (entry.action === "rollback" ? "restore" : "roll-back") : "none",
        },
      ]
    })

  const model = options.env.MOLLY_LEARN_MODEL?.trim() || config.reviewModel
  const rawLimit = options.env.MOLLY_LEARN_DAILY_TOKENS?.trim() ? options.env.MOLLY_LEARN_DAILY_TOKENS : config.dailyTokens?.toString()

  return {
    waiting: staged.toReversed().map((candidate) => ({
      id: candidate.id,
      kind: candidate.fact ? "fact" : candidate.kind === "skill_create" ? "create" : "patch",
      name: candidate.name,
      summary: candidate.fact ? candidate.fact.text : descriptionOf(candidate.proposal.content),
      content: candidate.fact ? candidate.fact.text : candidate.proposal.content,
      why: candidate.why,
      ...(candidate.fact ? { store: candidate.fact.store } : {}),
      ...(candidate.fact?.project ? { project: Memory.projectName(candidate.fact.project) } : candidate.project ? { project: candidate.project } : {}),
      sessions: sources([candidate], titles),
      source: candidate.source === "review" ? "review" : "assistant",
      flags: [...candidate.checks.scan, ...candidate.checks.lint.errors],
      edited: candidate.edited !== undefined,
      created: candidate.created,
    })),
    skills: [...live, ...gone],
    facts: factRows,
    history,
    snapshots: snapshots.toReversed().map((item) => ({ id: item.id, ts: item.ts, label: item.label })),
    settings: {
      enabled: config.enabled,
      auto: config.auto,
      ...(model ? { model } : {}),
      dailyTokens: Engine.dailyLimit(rawLimit),
      usedTokens: used,
      folders: config.disabledDirectories.length,
      factInterval: config.factInterval,
      skillInterval: config.skillInterval,
    },
    ...(review.last ? { lastReview: review.last } : {}),
    ...(review.skipped ? { lastSkipped: review.skipped } : {}),
  }
}
