export * as Curator from "./curator.js"

import { stat } from "node:fs/promises"
import path from "node:path"
import { Engine } from "./engine.js"
import { Home } from "./home.js"
import { Ledger } from "./ledger.js"

/**
 * A deterministic pass over the learned skills, with no model in it: a skill nobody has loaded for `staleDays` is marked
 * stale, one left for `archiveDays` moves to the archive. Pinned and locked skills are never touched. Overlapping skills
 * are only reported, never merged.
 */

/** The pass runs only this long after the user's last prompt. */
export const IDLE_HOURS = 2
/** Share of words two skills must have in common to be reported as overlapping. */
const OVERLAP = 0.5

const HOUR = 3_600_000
const DAY = 24 * HOUR

export type State = {
  /** When the curator first saw a learned skill: the first pass is a full interval later, and no age starts before it. */
  since?: number
  /** When the last pass started. */
  last?: number
  /** Skills marked stale by the last pass, by key, with when they were first marked. */
  stale?: Record<string, number>
}

export type Item = { readonly ref: Home.Ref; readonly idleDays: number }
export type Merge = { readonly skills: readonly [string, string]; readonly shared: number }
export type Plan = { readonly stale: readonly Item[]; readonly archive: readonly Item[]; readonly merges: readonly Merge[] }

const stateFile = (home: Home.Info) => Home.state(home, "curator.json")
const activityFile = (home: Home.Info) => Home.state(home, "activity.json")
export const reportFile = (home: Home.Info) => path.join(home.root, "reports", "curator.md")

export const state = (home: Home.Info) => Home.readJsonLoose<State>(stateFile(home), {})

const exists = (directory: string) =>
  stat(directory).then(
    () => true,
    () => false,
  )

/** Remembers when the user last prompted. Nothing is created for a home that holds nothing yet. */
export async function markPrompt(home: Home.Info, now = Date.now()) {
  if (await exists(home.root)) await Home.writeAtomic(activityFile(home), JSON.stringify({ lastPrompt: now }))
}

const lastPrompt = async (home: Home.Info) => (await Home.readJsonLoose<{ lastPrompt?: number }>(activityFile(home), {})).lastPrompt

/**
 * Whether a pass should start now, and if so claims it, so two servers do not both run one. The first call that finds a
 * learned skill only starts the clock.
 */
export async function claim(home: Home.Info, now = Date.now()) {
  const settings = await Engine.config(home)
  if (!settings.enabled || !settings.curator.enabled) return false
  if ((await Engine.allSkills(home)).length === 0) return false
  return Ledger.withLock(home, async () => {
    const current = await state(home)
    if (current.since === undefined) {
      await Home.writeAtomic(stateFile(home), JSON.stringify({ ...current, since: now }))
      return false
    }
    if (now - (current.last ?? current.since) < settings.curatorIntervalHours * HOUR) return false
    if (now - ((await lastPrompt(home)) ?? current.since) < IDLE_HOURS * HOUR) return false
    await Home.writeAtomic(stateFile(home), JSON.stringify({ ...current, last: now }))
    return true
  })
}

/**
 * The newest sign of life of each skill: a load, or a ledger change to any of its files (written, patched, restored from
 * the archive or by a rollback).
 */
async function lastSigns(home: Home.Info) {
  const signs = new Map<string, number>()
  const note = (key: string, ts: number) => signs.set(key, Math.max(ts, signs.get(key) ?? 0))
  for (const entry of await Ledger.read(home)) {
    const parsed = entry.target ? Home.parseSkillTarget(entry.target) : undefined
    if (parsed && !parsed.archived) note(Home.refKey(parsed.ref), entry.ts)
  }
  for (const [key, value] of Object.entries(await Engine.usage(home))) note(key, value.last)
  return signs
}

const words = (skill: Engine.SkillFile) =>
  new Set(
    `${skill.name.replaceAll("-", " ")} ${skill.description} ${skill.body}`
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 4),
  )

/** Pairs of skills, of the same project or with a global one, that say much the same. */
function overlaps(skills: readonly Engine.SkillFile[]): Merge[] {
  const sets = skills.map(words)
  return skills.flatMap((left, i) =>
    skills.slice(i + 1).flatMap((right, offset): Merge[] => {
      if (left.project && right.project && left.project !== right.project) return []
      const a = sets[i]!
      const b = sets[i + 1 + offset]!
      const both = [...a].filter((word) => b.has(word)).length
      const shared = both / (a.size + b.size - both || 1)
      return shared >= OVERLAP ? [{ skills: [Home.refKey(left), Home.refKey(right)], shared: Math.round(shared * 100) / 100 }] : []
    }),
  )
}

/** What a pass would do now. Reads only. */
export async function plan(home: Home.Info, now = Date.now()): Promise<Plan> {
  const settings = await Engine.config(home)
  const [skills, flags, signs, current] = await Promise.all([Engine.allSkills(home), Engine.flags(home), lastSigns(home), state(home)])
  const floor = current.since ?? now
  const items = skills.flatMap((skill): Item[] => {
    const key = Home.refKey(skill)
    if (flags[key]?.pinned || flags[key]?.locked) return []
    const ref = skill.project ? { name: skill.name, project: skill.project } : { name: skill.name }
    return [{ ref, idleDays: Math.floor((now - Math.max(floor, signs.get(key) ?? 0)) / DAY) }]
  })
  return {
    archive: items.filter((item) => item.idleDays >= settings.curator.archiveDays),
    stale: items.filter((item) => item.idleDays >= settings.curator.staleDays && item.idleDays < settings.curator.archiveDays),
    merges: overlaps(skills),
  }
}

export function report(found: Plan) {
  const list = (items: readonly Item[]) => (items.length === 0 ? "- none" : items.map((item) => `- ${Home.refKey(item.ref)}: unused ${item.idleDays} days`).join("\n"))
  const merges = found.merges.length === 0 ? "- none" : found.merges.map((item) => `- merge \`${item.skills[0]}\` and \`${item.skills[1]}\`? (${Math.round(item.shared * 100)}% of words shared)`).join("\n")
  return `## Archive\n${list(found.archive)}\n\n## Stale\n${list(found.stale)}\n\n## Overlapping skills (a suggestion only; nothing is merged)\n${merges}\n`
}

const writeReport = (home: Home.Info, found: Plan, now: number) =>
  Home.writeAtomic(reportFile(home), `# Curator report, ${new Date(now).toISOString()}\n\n${report(found)}`)

/** The same plan, written to `reports/curator.md`. Changes no skill. */
export async function dryRun(home: Home.Info, now = Date.now()) {
  const found = await plan(home, now)
  await writeReport(home, found, now)
  return found
}

export type Result = Plan & { readonly snapshot?: string }

/** One pass: a snapshot when anything will move, then each archive as its own rollback-able ledger group. */
export async function run(home: Home.Info, now = Date.now()): Promise<Result> {
  await Ledger.withLock(home, async () => {
    const current = await state(home)
    await Home.writeAtomic(stateFile(home), JSON.stringify({ ...current, since: current.since ?? now, last: now }))
  })
  const found = await plan(home, now)
  const snapshot = found.archive.length > 0 ? await Ledger.snapshot(home, "before the curator") : undefined
  const archived: Item[] = []
  for (const item of found.archive) {
    const key = Home.refKey(item.ref)
    const loaded = (await Engine.usage(home))[key]?.last
    try {
      await Engine.archive(home, item.ref, {
        actor: "system",
        note: `curator: unused ${item.idleDays} days`,
        // Under the lock: a load since the plan was made keeps the skill.
        guard: async () =>
          (await Engine.usage(home))[key]?.last === loaded ? undefined : new Ledger.Refusal("stale", `Skill \`${key}\` was just used.`),
      })
      archived.push(item)
    } catch (error) {
      if (!(error instanceof Ledger.Refusal)) throw error
    }
  }
  await Ledger.withLock(home, async () => {
    const current = await state(home)
    const stale = Object.fromEntries(found.stale.map((item) => [Home.refKey(item.ref), current.stale?.[Home.refKey(item.ref)] ?? now]))
    for (const key of Object.keys(stale))
      if (current.stale?.[key] === undefined) await Ledger.append(home, { actor: "system", action: "stale", target: "", before: null, after: null, note: key })
    await Home.writeAtomic(stateFile(home), JSON.stringify({ ...current, stale }))
  })
  const result = { ...found, archive: archived }
  await writeReport(home, result, now)
  return { ...result, snapshot: snapshot?.id }
}

/** The stale marks that still hold: a skill loaded since it was marked is no longer stale. */
export async function staleKeys(home: Home.Info) {
  const [current, usage] = await Promise.all([state(home), Engine.usage(home)])
  return new Set(Object.entries(current.stale ?? {}).flatMap(([key, since]) => ((usage[key]?.last ?? 0) > since ? [] : [key])))
}
