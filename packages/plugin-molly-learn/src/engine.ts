export * as Engine from "./engine.js"

import { readdir, rm } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { Diff } from "./diff.js"
import { Home } from "./home.js"
import { Ledger } from "./ledger.js"
import { Lint } from "./lint.js"
import { Scan } from "./scan.js"

export type Kind = "skill_create" | "skill_patch"
export type State = "staged" | "applied" | "rejected" | "expired" | "rolled_back"
export type Source = "review" | "propose-tool" | "explicit-request"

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
  decidedBy?: "user" | "verified-request"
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
  if (!Home.SKILL_NAME.test(name) || name.length > Lint.NAME_MAX) throw new Ledger.Refusal("missing", `\`${name}\` is not a valid skill name.`)
  return Ledger.withLock(home, async () => {
    const all = await flags(home)
    const next = { ...all, [name]: { ...all[name], [flag]: value } }
    if (!next[name]!.pinned && !next[name]!.locked) delete next[name]
    await Home.writeAtomic(flagsFile(home), JSON.stringify(next, null, 2))
  })
}

/** The guard reads the flags itself, so it sees them as they are when `Ledger.write` calls it under the tree lock. */
function guardFor(home: Home.Info, name: string, options: { baseHash?: string | null; deleting?: boolean }): Ledger.Change["guard"] {
  return async (current) => {
    const set = (await flags(home))[name]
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

const isCandidate = (value: unknown): value is Candidate =>
  typeof value === "object" && value !== null && typeof (value as Candidate).id === "string" && typeof (value as Candidate).state === "string"

/** Candidates that cannot be read are skipped: one damaged file must not stop learning. */
export async function list(home: Home.Info, state?: State): Promise<Candidate[]> {
  const names = (await readdir(Home.inbox(home)).catch(() => [] as string[])).filter((name) => name.endsWith(".json"))
  const all = await Promise.all(names.map((name) => Home.readJsonLoose<unknown>(path.join(Home.inbox(home), name), undefined)))
  return all.filter(isCandidate).filter((item) => state === undefined || item.state === state).sort((a, b) => a.created - b.created)
}

/** Staged candidates older than the window stop waiting for a decision. */
export async function expire(home: Home.Info, now = Date.now()) {
  const old = (await list(home, "staged")).filter((item) => now - item.created > EXPIRE_DAYS * 86_400_000)
  let expired = 0
  for (const item of old)
    await Ledger.withLock(home, async () => {
      // Re-read under the lock: another process may have decided it since the listing.
      const current = await get(home, item.id)
      if (current?.state !== "staged") return
      await save(home, { ...current, state: "expired", decided: now })
      expired++
    })
  return expired
}

export const KEEP_DECIDED_DAYS = 90

/**
 * Deletes decided candidates (applied, rejected, expired, rolled back) once they are old enough. The ledger and its blobs
 * are never pruned: rollback and the audit trail depend on them, and a skill-sized text per entry stays small.
 */
export async function prune(home: Home.Info, now = Date.now()) {
  const old = (await list(home)).filter((item) => item.state !== "staged" && now - (item.decided ?? item.created) > KEEP_DECIDED_DAYS * 86_400_000)
  await Promise.all(old.map((item) => rm(candidateFile(home, item.id), { force: true })))
  return old.length
}

/** One maintenance pass: expire the stale, then drop the long decided. */
export async function sweep(home: Home.Info, now = Date.now()) {
  return { expired: await expire(home, now), pruned: await prune(home, now) }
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

/**
 * Checks a proposal and, when it passes, stages it in the inbox. Nothing outside the inbox changes. The checks and the
 * write run under the tree lock, so two proposals cannot both pass the duplicate check and a `lock` set meanwhile holds.
 */
export function stage(
  home: Home.Info,
  input: Input,
  meta: { why: string; evidence: readonly Evidence[]; source: Source },
): Promise<Staged> {
  if (!Home.SKILL_NAME.test(input.name) || input.name.length > Lint.NAME_MAX)
    return Promise.resolve({ ok: false, reason: `Skill name must be lowercase-hyphen, at most ${Lint.NAME_MAX} characters.` })
  return Ledger.withLock(home, async (): Promise<Staged> => {
    const flag = (await flags(home))[input.name]
    if (flag?.locked) return { ok: false, reason: `Skill \`${input.name}\` is locked; nothing may change it.` }

    const current = await Home.readText(Home.skillFile(home, input.name))
    const built = build(input, current)
    if ("reason" in built) return { ok: false, reason: built.reason }

    const findings = Scan.scan(`${built.content}\n${meta.why}\n${meta.evidence.map((item) => item.why).join("\n")}`)
    if (findings.length > 0) {
      const rules = findings.map((finding) => `${finding.kind}:${finding.rule}`)
      await Ledger.appendRejection(home, { rules, note: `${input.kind} ${input.name} dropped by the safety scan` })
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
      // Content a skill rarely needs (URL, shell command, encoded payload) is flagged for the reader and keeps the
      // candidate out of `approve all`.
      checks: { lint, scan: Scan.risky(built.content) },
      created: Date.now(),
    }
    await save(home, candidate)
    return { ok: true, candidate }
  })
}

export async function diff(home: Home.Info, candidate: Candidate) {
  const current = await Home.readText(Home.skillFile(home, candidate.name))
  return Diff.unified(current ?? null, candidate.proposal.content, `skills/${candidate.name}/SKILL.md`)
}

/** Writes an approved candidate: guard, ledger entry, then the file, all under the tree lock. */
export async function approve(home: Home.Info, id: string, decidedBy: "user" | "verified-request" = "user") {
  const candidate = await get(home, id)
  if (!candidate) throw new Ledger.Refusal("missing", `No candidate ${id}.`)
  if (candidate.state !== "staged") throw new Ledger.Refusal("stale", `Candidate ${id} is already ${candidate.state}.`)
  const entry = await Ledger.write(home, {
    target: `skills/${candidate.name}/SKILL.md`,
    content: candidate.proposal.content,
    // The ledger names who wrote the text, not who approved it: the user's click is recorded on the candidate.
    actor: candidate.source === "review" ? "review" : "agent",
    action: candidate.kind === "skill_create" ? "create" : "patch",
    candidate: candidate.id,
    note: decidedBy === "verified-request" ? "applied at once on an explicit request verified against the user's message" : undefined,
    guard: guardFor(home, candidate.name, { baseHash: candidate.proposal.baseHash }),
  })
  candidate.state = "applied"
  candidate.decided = entry.ts
  candidate.decidedBy = decidedBy
  candidate.ledgerEntry = entry.id
  await save(home, candidate)
  return { candidate, entry }
}

export function reject(home: Home.Info, id: string, reason?: string) {
  return Ledger.withLock(home, async () => {
    const candidate = await get(home, id)
    if (!candidate) throw new Ledger.Refusal("missing", `No candidate ${id}.`)
    if (candidate.state !== "staged") throw new Ledger.Refusal("stale", `Candidate ${id} is already ${candidate.state}.`)
    candidate.state = "rejected"
    candidate.decided = Date.now()
    candidate.decidedBy = "user"
    candidate.reason = reason
    await save(home, candidate)
    return candidate
  })
}

/**
 * An explicit "remember" whose trigger the caller has verified against the session (see `Trust.explicit`): staged and
 * applied in one step, reversible with the returned entry. The ledger records the agent as the author.
 */
export async function remember(home: Home.Info, input: Input, meta: { why: string; evidence: readonly Evidence[] }) {
  const staged = await stage(home, input, { ...meta, source: "explicit-request" })
  if (!staged.ok) return staged
  return { ok: true as const, ...(await approve(home, staged.candidate.id, "verified-request")) }
}

/** Deletes a learned skill. The file survives in the ledger's blobs. `by` says who asked: the user's command or the agent. */
export async function forget(home: Home.Info, name: string, by: "user" | "agent" = "user") {
  if (!Home.SKILL_NAME.test(name) || name.length > Lint.NAME_MAX) throw new Ledger.Refusal("missing", `\`${name}\` is not a valid skill name.`)
  const file = Home.skillFile(home, name)
  if ((await Home.readText(file)) === undefined) throw new Ledger.Refusal("missing", `There is no learned skill \`${name}\`.`)
  return Ledger.write(home, {
    target: Home.relative(home, file),
    content: null,
    actor: by,
    action: "delete",
    note: by === "agent" ? "forgotten at once on an explicit request verified against the user's message" : undefined,
    guard: guardFor(home, name, { deleting: true }),
  })
}

export async function rollback(home: Home.Info, entryID: string) {
  if (!Home.ENTRY_ID.test(entryID)) throw new Ledger.Refusal("unknown-entry", `\`${entryID}\` is not a ledger entry ID.`)
  const entry = (await Ledger.read(home)).find((item) => item.id === entryID)
  const name = entry?.target.split("/")[1]
  const done = await Ledger.rollback(home, entryID, {
    guard: name ? guardFor(home, name, {}) : undefined,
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

/**
 * Applies the staged candidates a person can reasonably approve in bulk, after a snapshot of the whole tree so the batch
 * can be undone in one step. Only candidates from the review pass and without a risk flag qualify: what the model
 * itself put in the inbox (a proposal, an unverified `learn`) must be read and approved one at a time, because its
 * summary line is text the model chose.
 */
export async function approveAll(home: Home.Info) {
  const staged = await list(home, "staged")
  const eligible = staged.filter((item) => item.source === "review" && item.checks.scan.length === 0)
  const skipped = staged.filter((item) => !eligible.includes(item)).map((item) => ({ id: item.id, ok: false, message: `not applied in bulk (${item.source === "review" ? `flagged ${item.checks.scan.join(", ")}` : `proposed by the assistant`}); read it with /learn show and approve it by id` }))
  if (eligible.length === 0) return { snapshot: undefined, results: skipped }
  const snapshot = await Ledger.snapshot(home, `before approving ${eligible.length} candidates`)
  const results: { id: string; ok: boolean; message: string }[] = []
  for (const item of eligible) {
    try {
      await approve(home, item.id)
      results.push({ id: item.id, ok: true, message: "applied" })
    } catch (error) {
      if (!(error instanceof Ledger.Refusal)) throw error
      results.push({ id: item.id, ok: false, message: error.message })
    }
  }
  return { snapshot, results: [...results, ...skipped] }
}

// --- daily token budget --------------------------------------------------------------------------------------------

export const DEFAULT_DAILY_TOKENS = 200_000
const day = (now: number) => new Date(now).toISOString().slice(0, 10)

/**
 * Estimated tokens of a prompt. Latin text runs about four characters a token; Cyrillic and other scripts about
 * one and a half, so counting every character as a quarter token would undercount them badly.
 */
export function estimateTokens(text: string) {
  let wide = 0
  for (const char of text) if (char.charCodeAt(0) > 0x7f) wide++
  return Math.ceil((text.length - wide) / 4 + wide / 1.5)
}

/** Counts estimated tokens against today's limit; returns false, spending nothing, when the call would exceed it. */
export function spend(home: Home.Info, tokens: number, limit = DEFAULT_DAILY_TOKENS, now = Date.now()) {
  return Ledger.withLock(home, async () => {
    const file = Home.state(home, "usage.json")
    const usage = await usageToday(file, now)
    if (usage.tokens + tokens > limit) return { ok: false as const, used: usage.tokens, limit }
    await Home.writeAtomic(file, JSON.stringify({ day: day(now), tokens: usage.tokens + tokens }))
    return { ok: true as const, used: usage.tokens + tokens, limit }
  })
}

/** Gives back tokens counted for a call that then failed, so an outage does not burn the day's budget. */
export function refund(home: Home.Info, tokens: number, now = Date.now()) {
  return Ledger.withLock(home, async () => {
    const file = Home.state(home, "usage.json")
    const usage = await usageToday(file, now)
    await Home.writeAtomic(file, JSON.stringify({ day: day(now), tokens: Math.max(0, usage.tokens - tokens) }))
  })
}

// A damaged usage file reads as an empty day: the budget is a cost guard, not a safety control.
async function usageToday(file: string, now: number) {
  const usage = await Home.readJsonLoose<{ day?: string; tokens?: number }>(file, {})
  return { tokens: usage.day === day(now) && typeof usage.tokens === "number" ? usage.tokens : 0 }
}

/** `MOLLY_LEARN_DAILY_TOKENS`: a non-negative integer, where 0 switches review off; anything else means the default. */
export function dailyLimit(value: string | undefined) {
  if (value === undefined || value.trim() === "") return DEFAULT_DAILY_TOKENS
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : DEFAULT_DAILY_TOKENS
}

// --- configuration -------------------------------------------------------------------------------------------------

export type Config = { enabled: boolean; disabledDirectories: string[] }

/**
 * `learned/config.json`: a global switch and project directories that must never be learned from. A file that exists but
 * does not parse throws `Home.Corrupt` instead of reading as defaults: the privacy settings in it must not vanish quietly.
 */
export async function config(home: Home.Info): Promise<Config> {
  const file = path.join(home.root, "config.json")
  const stored = await Home.readJson<unknown>(file, {})
  const bad = (why: string) => new Error(`${file} ${why}; fix or delete it.`)
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) throw bad("must be a JSON object")
  const { enabled = true, disabledDirectories = [] } = stored as { enabled?: unknown; disabledDirectories?: unknown }
  if (typeof enabled !== "boolean") throw bad('has an "enabled" that is not true or false')
  if (!Array.isArray(disabledDirectories) || disabledDirectories.some((dir) => typeof dir !== "string"))
    throw bad('has a "disabledDirectories" that is not a list of paths')
  const directories = (disabledDirectories as string[]).map((dir) => {
    const expanded = dir === "~" ? homedir() : dir.startsWith("~/") ? path.join(homedir(), dir.slice(2)) : dir
    if (!path.isAbsolute(expanded)) throw bad(`has the relative path ${JSON.stringify(dir)} in "disabledDirectories"`)
    return path.resolve(expanded)
  })
  return { enabled, disabledDirectories: directories }
}

export const learnable = (settings: Config, directory: string) =>
  settings.enabled &&
  !settings.disabledDirectories.some((dir) => directory === dir || directory.startsWith(dir.endsWith("/") ? dir : `${dir}/`))
