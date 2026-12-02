export * as Engine from "./engine.js"

import { readdir } from "node:fs/promises"
import path from "node:path"
import { Diff } from "./diff.js"
import { Home } from "./home.js"
import { Ledger } from "./ledger.js"
import { Lint } from "./lint.js"
import { Scan } from "./scan.js"

export type Kind = "skill_create" | "skill_patch"
export type State = "staged" | "applied" | "rejected" | "expired" | "rolled_back"
export type Source = "review" | "propose-tool" | "user-explicit"

export type Evidence = {
  readonly sessionID?: string
  readonly messageID?: string
  readonly why: string
}

export type Candidate = {
  readonly id: string
  readonly kind: Kind
  readonly name: string
  /** The full SKILL.md this candidate would leave on disk, and the hash of the file it was written against. */
  readonly proposal: { readonly content: string; readonly baseHash: string | null }
  readonly why: string
  readonly evidence: readonly Evidence[]
  readonly source: Source
  state: State
  readonly checks: { readonly lint: Lint.Result; readonly scan: readonly string[] }
  readonly created: number
  decided?: number
  decidedBy?: "user"
  ledgerEntry?: string
  reason?: string
}

export type Staged = { readonly ok: true; readonly candidate: Candidate } | { readonly ok: false; readonly reason: string }

export type Input =
  | {
      readonly kind: "skill_create"
      readonly name: string
      readonly description: string
      readonly body: string
    }
  | {
      readonly kind: "skill_patch"
      readonly name: string
      readonly find: string
      readonly replace: string
      readonly description?: string
    }

export const EXPIRE_DAYS = 30

// --- skills on disk ------------------------------------------------------------------------------------------------

export type SkillFile = {
  readonly name: string
  readonly description: string
  readonly body: string
  readonly path: string
  readonly text: string
}

export async function skills(home: Home.Info): Promise<SkillFile[]> {
  const names = await readdir(Home.skills(home)).catch(() => [] as string[])
  const found = await Promise.all(
    names.sort().map(async (name) => {
      const file = Home.skillFile(home, name)
      const text = await Home.readText(file)
      const parsed = text === undefined ? undefined : Lint.parse(text)
      if (text === undefined || !parsed) return []
      return [{ name, description: parsed.data.description ?? "", body: parsed.body, path: file, text }]
    }),
  )
  return found.flat()
}

// --- pin and lock --------------------------------------------------------------------------------------------------

type Flags = Record<string, { pinned?: boolean; locked?: boolean }>
const flagsFile = (home: Home.Info) => Home.state(home, "flags.json")

export const flags = (home: Home.Info) => Home.readJson<Flags>(flagsFile(home), {})

/** `locked` blocks every write to a skill; `pinned` blocks deleting it. Both survive restarts and rollbacks. */
export function setFlag(home: Home.Info, name: string, flag: "pinned" | "locked", value: boolean) {
  return Ledger.withLock(home, async () => {
    const all = await flags(home)
    const next = { ...all, [name]: { ...all[name], [flag]: value } }
    if (!next[name]!.pinned && !next[name]!.locked) delete next[name]
    await Home.writeAtomic(flagsFile(home), JSON.stringify(next, null, 2))
  })
}

async function guardFor(home: Home.Info, name: string, options: { baseHash?: string | null; deleting?: boolean }) {
  const set = (await flags(home))[name]
  return (current: string | null) => {
    if (set?.locked) return new Ledger.Refusal("locked", `Skill \`${name}\` is locked; unlock it before changing it.`)
    if (set?.pinned && options.deleting) return new Ledger.Refusal("pinned", `Skill \`${name}\` is pinned and cannot be deleted.`)
    if (options.baseHash !== undefined && (current === null ? null : Ledger.sha256(current)) !== options.baseHash)
      return new Ledger.Refusal("stale", `Skill \`${name}\` changed after this candidate was proposed; review it again.`)
    return undefined
  }
}

// --- the inbox -----------------------------------------------------------------------------------------------------

const candidateFile = (home: Home.Info, id: string) => path.join(Home.inbox(home), `${id}.json`)
const save = (home: Home.Info, candidate: Candidate) => Home.writeAtomic(candidateFile(home, candidate.id), JSON.stringify(candidate, null, 2))

export const get = (home: Home.Info, id: string) =>
  Home.CANDIDATE_ID.test(id) ? Home.readJson<Candidate | undefined>(candidateFile(home, id), undefined) : Promise.resolve(undefined)

export async function list(home: Home.Info, state?: State): Promise<Candidate[]> {
  const names = (await readdir(Home.inbox(home)).catch(() => [] as string[])).filter((name) => name.endsWith(".json"))
  const all = await Promise.all(names.map((name) => Home.readJson<Candidate>(path.join(Home.inbox(home), name), undefined as never)))
  return all.filter((item) => state === undefined || item.state === state).sort((a, b) => a.created - b.created)
}

/** Staged candidates older than the window stop waiting for a decision. */
export async function expire(home: Home.Info, now = Date.now()) {
  const old = (await list(home, "staged")).filter((item) => now - item.created > EXPIRE_DAYS * 86_400_000)
  await Promise.all(old.map((item) => save(home, { ...item, state: "expired", decided: now })))
  return old.length
}

function build(input: Input, current: string | undefined): { content: string } | { reason: string } {
  if (input.kind === "skill_create") {
    if (current !== undefined) return { reason: `Skill \`${input.name}\` already exists; propose a patch to it instead of a new skill.` }
    return { content: Lint.render({ name: input.name, description: input.description.trim(), body: input.body }) }
  }
  if (current === undefined) return { reason: `There is no learned skill \`${input.name}\` to patch.` }
  if (input.find.length === 0) return { reason: "`find` must be a non-empty exact excerpt of the current SKILL.md." }
  const first = current.indexOf(input.find)
  if (first === -1) return { reason: "`find` does not occur in the current SKILL.md; re-read the skill and copy an exact excerpt." }
  if (current.indexOf(input.find, first + 1) !== -1) return { reason: "`find` occurs more than once; include more context so it is unique." }
  const parsed = Lint.parse(current)
  const patched = current.slice(0, first) + input.replace + current.slice(first + input.find.length)
  const next = Lint.parse(patched)
  if (!parsed || !next) return { reason: "The patch would break the frontmatter." }
  return {
    content: Lint.render({
      name: next.data.name ?? input.name,
      description: (input.description ?? next.data.description ?? "").trim(),
      version: (Number(parsed.data.version) || 1) + 1,
      body: next.body,
    }),
  }
}

/** Checks a proposal and, when it passes, stages it in the inbox. Nothing outside the inbox changes. */
export async function stage(
  home: Home.Info,
  input: Input,
  meta: { why: string; evidence: readonly Evidence[]; source: Source },
): Promise<Staged> {
  if (!Home.SKILL_NAME.test(input.name) || input.name.length > Lint.NAME_MAX)
    return { ok: false, reason: `Skill name must be lowercase-hyphen, at most ${Lint.NAME_MAX} characters.` }
  const flag = (await flags(home))[input.name]
  if (flag?.locked) return { ok: false, reason: `Skill \`${input.name}\` is locked; nothing may change it.` }

  const current = await Home.readText(Home.skillFile(home, input.name))
  const built = build(input, current)
  if ("reason" in built) return { ok: false, reason: built.reason }

  const findings = Scan.scan(`${built.content}\n${meta.why}\n${meta.evidence.map((item) => item.why).join("\n")}`)
  if (findings.length > 0) {
    const rules = findings.map((finding) => `${finding.kind}:${finding.rule}`)
    await Ledger.logRejection(home, { rules, note: `${input.kind} ${input.name} dropped by the safety scan` })
    return { ok: false, reason: `Rejected by the safety scan (${rules.join(", ")}). Rewrite the text without those patterns.` }
  }

  const lint = Lint.skill(input.name, built.content)
  if (lint.errors.length > 0) return { ok: false, reason: `Lint failed: ${lint.errors.join("; ")}` }

  const baseHash = current === undefined ? null : Ledger.sha256(current)
  const duplicate = (await list(home, "staged")).find(
    (item) => item.name === input.name && item.proposal.content === built.content && item.proposal.baseHash === baseHash,
  )
  if (duplicate) return { ok: true, candidate: duplicate }

  const candidate: Candidate = {
    id: Ledger.newID("c"),
    kind: input.kind,
    name: input.name,
    proposal: { content: built.content, baseHash },
    why: meta.why,
    evidence: meta.evidence,
    source: meta.source,
    state: "staged",
    checks: { lint, scan: [] },
    created: Date.now(),
  }
  await save(home, candidate)
  return { ok: true, candidate }
}

export async function diff(home: Home.Info, candidate: Candidate) {
  const current = await Home.readText(Home.skillFile(home, candidate.name))
  return Diff.unified(current ?? null, candidate.proposal.content, `skills/${candidate.name}/SKILL.md`)
}

/** Writes an approved candidate: guard, ledger entry, then the file, all under the tree lock. */
export async function approve(home: Home.Info, id: string, decidedBy: "user" = "user") {
  const candidate = await get(home, id)
  if (!candidate) throw new Ledger.Refusal("missing", `No candidate ${id}.`)
  if (candidate.state !== "staged") throw new Ledger.Refusal("stale", `Candidate ${id} is already ${candidate.state}.`)
  const entry = await Ledger.write(home, {
    target: `skills/${candidate.name}/SKILL.md`,
    content: candidate.proposal.content,
    actor: candidate.source === "user-explicit" ? "user" : candidate.source === "review" ? "review" : "agent",
    action: candidate.kind === "skill_create" ? "create" : "patch",
    candidate: candidate.id,
    guard: await guardFor(home, candidate.name, { baseHash: candidate.proposal.baseHash }),
  })
  candidate.state = "applied"
  candidate.decided = entry.ts
  candidate.decidedBy = decidedBy
  candidate.ledgerEntry = entry.id
  await save(home, candidate)
  return { candidate, entry }
}

export async function reject(home: Home.Info, id: string, reason?: string) {
  const candidate = await get(home, id)
  if (!candidate) throw new Ledger.Refusal("missing", `No candidate ${id}.`)
  if (candidate.state !== "staged") throw new Ledger.Refusal("stale", `Candidate ${id} is already ${candidate.state}.`)
  candidate.state = "rejected"
  candidate.decided = Date.now()
  candidate.decidedBy = "user"
  candidate.reason = reason
  await save(home, candidate)
  return candidate
}

/** An explicit "remember" from the user: staged and applied in one step, reversible with the returned entry. */
export async function remember(home: Home.Info, input: Input, meta: { why: string; evidence: readonly Evidence[] }) {
  const staged = await stage(home, input, { ...meta, source: "user-explicit" })
  if (!staged.ok) return staged
  return { ok: true as const, ...(await approve(home, staged.candidate.id)) }
}

/** An explicit "forget": deletes a learned skill. The file survives in the ledger's blobs. */
export async function forget(home: Home.Info, name: string) {
  if (!Home.SKILL_NAME.test(name) || name.length > Lint.NAME_MAX) throw new Ledger.Refusal("missing", `\`${name}\` is not a valid skill name.`)
  const file = Home.skillFile(home, name)
  if ((await Home.readText(file)) === undefined) throw new Ledger.Refusal("missing", `There is no learned skill \`${name}\`.`)
  return Ledger.write(home, {
    target: Home.relative(home, file),
    content: null,
    actor: "user",
    action: "delete",
    guard: await guardFor(home, name, { deleting: true }),
  })
}

export async function rollback(home: Home.Info, entryID: string) {
  if (!Home.ENTRY_ID.test(entryID)) throw new Ledger.Refusal("unknown-entry", `\`${entryID}\` is not a ledger entry ID.`)
  const entry = (await Ledger.read(home)).find((item) => item.id === entryID)
  const name = entry?.target.split("/")[1]
  const done = await Ledger.rollback(home, entryID, {
    guard: name ? await guardFor(home, name, {}) : undefined,
  })
  if (entry?.candidate) {
    const candidate = await get(home, entry.candidate)
    if (candidate?.state === "applied") await save(home, { ...candidate, state: "rolled_back" })
  }
  return done
}

/** Restores a snapshot. A locked skill refuses every write, so any lock stops the whole restore before it starts. */
export async function restore(home: Home.Info, snapshotID: string) {
  const locked = Object.entries(await flags(home)).filter(([, flag]) => flag.locked).map(([name]) => name)
  if (locked.length > 0) throw new Ledger.Refusal("locked", `Unlock ${locked.join(", ")} before restoring a snapshot.`)
  return Ledger.restore(home, snapshotID)
}

/** Applies every staged candidate, after a snapshot of the whole tree so the batch can be undone in one step. */
export async function approveAll(home: Home.Info) {
  const staged = await list(home, "staged")
  if (staged.length === 0) return { snapshot: undefined, results: [] }
  const snapshot = await Ledger.snapshot(home, `before approving ${staged.length} candidates`)
  const results: { id: string; ok: boolean; message: string }[] = []
  for (const item of staged) {
    try {
      await approve(home, item.id)
      results.push({ id: item.id, ok: true, message: "applied" })
    } catch (error) {
      if (!(error instanceof Ledger.Refusal)) throw error
      results.push({ id: item.id, ok: false, message: error.message })
    }
  }
  return { snapshot, results }
}

// --- daily token budget --------------------------------------------------------------------------------------------

export const DEFAULT_DAILY_TOKENS = 200_000
const day = (now: number) => new Date(now).toISOString().slice(0, 10)

/** Counts estimated tokens against today's limit; returns false, spending nothing, when the call would exceed it. */
export function spend(home: Home.Info, tokens: number, limit = DEFAULT_DAILY_TOKENS, now = Date.now()) {
  return Ledger.withLock(home, async () => {
    const file = Home.state(home, "usage.json")
    const usage = await Home.readJson<{ day: string; tokens: number }>(file, { day: day(now), tokens: 0 })
    const used = usage.day === day(now) ? usage.tokens : 0
    if (used + tokens > limit) return { ok: false as const, used, limit }
    await Home.writeAtomic(file, JSON.stringify({ day: day(now), tokens: used + tokens }))
    return { ok: true as const, used: used + tokens, limit }
  })
}

// --- configuration -------------------------------------------------------------------------------------------------

export type Config = { enabled: boolean; disabledDirectories: string[] }

/** `learned/config.json`: a global switch and project directories that must never be learned from. */
export async function config(home: Home.Info): Promise<Config> {
  const stored = await Home.readJson<Partial<Config>>(path.join(home.root, "config.json"), {})
  return { enabled: stored.enabled ?? true, disabledDirectories: stored.disabledDirectories ?? [] }
}

export const learnable = (settings: Config, directory: string) =>
  settings.enabled &&
  !settings.disabledDirectories.some((dir) => directory === dir || directory.startsWith(dir.endsWith("/") ? dir : `${dir}/`))
