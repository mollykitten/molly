export * as View from "./view.js"

import { Curator } from "./curator.js"
import { Engine } from "./engine.js"
import { Home } from "./home.js"
import { Ledger } from "./ledger.js"
import { Lint } from "./lint.js"
import { Memory } from "./memory.js"
import type { Learn } from "./rpc.js"

const descriptionOf = (content: string) => Lint.parse(content)?.data.description ?? ""

const kindOf = (candidate: Engine.Candidate): Learn.Candidate["kind"] =>
  candidate.fact ? "fact" : candidate.file ? "file" : candidate.kind === "skill_create" ? "create" : "patch"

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

/**
 * The live skill file a ledger entry changed, or undefined. An archive copy is not its own row, and neither is a support
 * file that only went along: moved with its skill, restored from a snapshot's group or taken back with it.
 */
const skillEntry = (entry: Ledger.Entry) => {
  const parsed = Home.parseSkillTarget(entry.target)
  if (!parsed || parsed.archived) return undefined
  return parsed.file === "SKILL.md" || !entry.group ? parsed : undefined
}

/** Adding or removing a support file reads as a change to its skill. */
const actionOf = (entry: Ledger.Entry) =>
  entry.action !== "rollback" && skillEntry(entry)?.file !== "SKILL.md" && (entry.action === "create" || entry.action === "delete") ? "patch" : entry.action

/** Whether every file an entry's operation wrote is still as it left it, so undoing it loses nothing. */
function stillNewest(entries: readonly Ledger.Entry[]) {
  const newest = new Map(entries.filter((entry) => entry.target !== "").map((entry) => [entry.target, entry]))
  return (entry: Ledger.Entry) =>
    (entry.group ? entries.filter((item) => item.group === entry.group && item.target !== "") : [entry]).every(
      (item) => newest.get(item.target)?.id === item.id,
    )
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
  const isNewest = stillNewest(entries)
  const since = startOfDay(now)

  const facts = await Memory.all(home)
  const automatic = applied
    .concat(rolledBack)
    .filter((candidate) => candidate.decidedBy === "auto" && candidate.evidence.some((item) => item.sessionID === sessionID))
    .toSorted((a, b) => (a.decided ?? 0) - (b.decided ?? 0))

  return {
    applied: automatic.map((candidate) => {
      const entry = entries.find((item) => item.id === candidate.ledgerEntry)
      const fact = candidate.fact
      const kept = fact
        ? facts.some((store) => store.target === Memory.target({ store: fact.store, project: fact.project }) && store.facts.includes(fact.text))
        : true
      // A fact edited or removed in Memory is not an Undo; it only has nothing left to take back.
      const gone = !(fact && kept) && (candidate.state === "rolled_back" || undone.has(candidate.ledgerEntry ?? ""))
      return {
        entry: candidate.ledgerEntry ?? "",
        ts: candidate.decided ?? candidate.created,
        kind: kindOf(candidate),
        name: fact ? fact.text : candidate.name,
        ...(candidate.file ? { file: candidate.file } : {}),
        undoable: !gone && entry !== undefined && (fact ? kept : !Engine.superseded(entries, entry)),
        undone: gone,
      }
    }),
    staged: mine.map((candidate) => ({
      id: candidate.id,
      name: candidate.name,
      kind: kindOf(candidate),
      ...(candidate.projectKey ? { projectKey: candidate.projectKey } : {}),
      ...(candidate.file ? { file: candidate.file, ...(candidate.remove ? { remove: true } : {}) } : {}),
      summary: candidate.fact ? candidate.fact.text : candidate.file ? "" : descriptionOf(candidate.proposal.content),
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
        const skill = skillEntry(entry)
        if (!skill) return []
        // Archiving reads as a removal, bringing back as a new skill.
        const action = entry.move === "archive" ? "delete" : entry.move === "unarchive" ? "create" : (actionOf(entry) as "create" | "patch" | "delete")

        return [
          {
            entry: entry.id,
            name: skill.ref.name,
            action,
            summary: summaries.get(entry.id) ?? "",
            ts: entry.ts,
            undoable: !undone.has(entry.id) && isNewest(entry),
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
  const [staged, applied, rolledBack, entries, skills, archived, flags, usage, stale, facts, snapshots, config, used, review] = await Promise.all([
    Engine.list(home, "staged"),
    Engine.list(home, "applied"),
    Engine.list(home, "rolled_back"),
    Ledger.read(home),
    Engine.allSkills(home),
    Engine.allSkills(home, true),
    Engine.flags(home),
    Engine.usage(home),
    Curator.staleKeys(home),
    Memory.all(home),
    Ledger.snapshots(home),
    Engine.config(home),
    Engine.used(home, now),
    Engine.reviewState(home),
  ])
  const titles = await options.titles(sessionIDs([...staged, ...applied, ...rolledBack]))
  const undone = rolledBackEntries(entries)
  const isNewest = stillNewest(entries)
  const newest = new Map(entries.filter((entry) => entry.target !== "").map((entry) => [entry.target, entry]))
  const fileEntries = entries.filter((entry) => entry.target !== "" && ["create", "patch", "delete", "rollback", "restore"].includes(entry.action))
  const firstSeen = (target: string) => fileEntries.find((entry) => entry.target === target && entry.before === null)?.ts
  const lastChange = (target: string) => fileEntries.findLast((entry) => entry.target === target)?.ts ?? 0

  const learnedFrom = (key: string) =>
    [...applied, ...rolledBack].filter((candidate) => !candidate.fact && Home.refKey(Engine.refOf(candidate)) === key)
  // A project skill names its project; a global one the project of the session that last taught it.
  const placed = (ref: Home.Ref, from: readonly Engine.Candidate[]) => {
    if (ref.project) return { project: Memory.projectName(ref.project), projectKey: ref.project }
    const project = from.findLast((candidate) => candidate.project)?.project
    return project ? { project } : {}
  }

  const refOfFile = (skill: Engine.SkillFile): Home.Ref => (skill.project ? { name: skill.name, project: skill.project } : { name: skill.name })
  const changed = (row: Learn.SkillRow) => lastChange(Home.skillTarget({ name: row.name, ...(row.projectKey ? { project: row.projectKey } : {}) }))
  const live: Learn.SkillRow[] = skills.map((skill) => {
    const ref = refOfFile(skill)
    const key = Home.refKey(ref)
    const from = learnedFrom(key)
    return {
      name: skill.name,
      description: skill.description,
      ...placed(ref, from),
      uses: usage[key]?.uses ?? 0,
      pinned: Boolean(flags[key]?.pinned),
      locked: Boolean(flags[key]?.locked),
      isNew: (firstSeen(Home.skillTarget(ref)) ?? 0) >= now - WEEK,
      rolledBack: false,
      ...(stale.has(key) ? { stale: true } : {}),
      sessions: sources(from, titles),
    }
  })
  live.sort((a, b) => changed(b) - changed(a))

  // A skill whose newest change is a rollback that left no file: shown until it is restored or dismissed. The rollback
  // entry's `before` is the text it removed, so the description comes from there.
  const present = new Set(skills.map((skill) => Home.refKey(refOfFile(skill))))
  const shelved: Learn.SkillRow[] = archived
    .filter((skill) => !present.has(Home.refKey(refOfFile(skill))))
    .map((skill) => {
      const ref = refOfFile(skill)
      const key = Home.refKey(ref)
      const from = learnedFrom(key)
      return {
        name: skill.name,
        description: skill.description,
        ...placed(ref, from),
        uses: usage[key]?.uses ?? 0,
        pinned: false,
        locked: Boolean(flags[key]?.locked),
        isNew: false,
        rolledBack: false,
        archived: true,
        sessions: sources(from, titles),
      }
    })
  for (const skill of archived) present.add(Home.refKey(refOfFile(skill)))
  const gone: Learn.SkillRow[] = await Promise.all(
    [...newest.values()]
      .flatMap((entry) => {
        const found = skillEntry(entry)
        if (found?.file !== "SKILL.md") return []
        const key = Home.refKey(found.ref)
        const removed = !present.has(key) && !flags[key]?.hidden && entry.action === "rollback" && entry.after === null && !undone.has(entry.id)
        return removed ? [{ entry, ref: found.ref, key }] : []
      })
      .map(async ({ entry, ref, key }) => {
        const from = learnedFrom(key)
        const text = entry.before ? await Ledger.getBlob(home, entry.before) : undefined
        return {
          name: ref.name,
          description: text ? descriptionOf(text) : "",
          ...placed(ref, from),
          uses: usage[key]?.uses ?? 0,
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
    .flatMap((entry): Learn.HistoryRow[] => {
      const flag = ["pin", "unpin", "lock", "unlock"].includes(entry.action)
      const place = Memory.placeOf(entry.target)
      const skill = skillEntry(entry)?.ref.name
      if (!flag && !skill && !place) return []
      const subject = place ? "fact" : "skill"
      const name = flag ? (entry.note ?? "") : place ? (place.project ? Memory.projectName(place.project) : place.store) : (skill ?? "")
      // An automatic fact can be taken back at any time: its Undo removes the one line.
      const removable =
        entry.auto === true &&
        place !== undefined &&
        applied.some((candidate) => candidate.ledgerEntry === entry.id && facts.some((store) => store.facts.includes(candidate.fact?.text ?? "")))
      // The same refusal as `Engine.undo`: an automatic change of a skill is not offered once the skill changed again.
      const covered = entry.auto === true && Home.parseSkillTarget(entry.target) !== undefined && Engine.superseded(entries, entry)
      const open = !flag && !undone.has(entry.id) && !covered && (isNewest(entry) || removable)
      return [
        {
          entry: entry.id,
          ts: entry.ts,
          action: (entry.action !== "rollback" && entry.move ? entry.move : place || flag ? entry.action : actionOf(entry)) as Learn.HistoryRow["action"],
          subject,
          name,
          actor: entry.actor,
          ...(entry.auto ? { auto: true } : {}),
          mode: open ? (entry.action === "rollback" ? "restore" : "roll-back") : "none",
        },
      ]
    })
    .slice(0, HISTORY)

  const model = options.env.MOLLY_LEARN_MODEL?.trim() || config.reviewModel
  const rawLimit = options.env.MOLLY_LEARN_DAILY_TOKENS?.trim() ? options.env.MOLLY_LEARN_DAILY_TOKENS : config.dailyTokens?.toString()

  return {
    waiting: staged.toReversed().map((candidate) => ({
      id: candidate.id,
      kind: kindOf(candidate),
      ...(candidate.projectKey ? { projectKey: candidate.projectKey } : {}),
      ...(candidate.file ? { file: candidate.file, ...(candidate.remove ? { remove: true } : {}) } : {}),
      name: candidate.name,
      summary: candidate.fact ? candidate.fact.text : candidate.file ? "" : descriptionOf(candidate.proposal.content),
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
    skills: [...live, ...gone, ...shelved],
    facts: factRows,
    history,
    snapshots: snapshots.toReversed().map((item) => ({ id: item.id, ts: item.ts, label: item.label })),
    settings: {
      enabled: config.enabled,
      auto: config.auto,
      apply: config.apply,
      ...(model ? { model } : {}),
      dailyTokens: Engine.dailyLimit(rawLimit),
      usedTokens: used,
      folders: config.disabledDirectories.length,
      factInterval: config.factInterval,
      skillInterval: config.skillInterval,
      curator: { ...config.curator, intervalHours: config.curatorIntervalHours },
    },
    ...(review.last ? { lastReview: review.last } : {}),
    ...(review.skipped ? { lastSkipped: review.skipped } : {}),
  }
}
