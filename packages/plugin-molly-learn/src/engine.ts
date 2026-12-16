export * as Engine from "./engine.js"

import { readdir, rm } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { Diff } from "./diff.js"
import { Home } from "./home.js"
import { Ledger } from "./ledger.js"
import { Lint } from "./lint.js"
import { Memory } from "./memory.js"
import { Scan } from "./scan.js"

export type Kind = "skill_create" | "skill_patch" | "skill_file" | "fact"
export type State = "staged" | "applied" | "rejected" | "expired" | "rolled_back"
export type Source = "review" | "propose-tool" | "explicit-request"

export type Evidence = {
  readonly sessionID?: string
  readonly messageID?: string
  readonly why: string
}

/** A fact candidate: one line for one of the memory stores. The store file is rebuilt from the file as it is at approval. */
export type FactInfo = {
  readonly store: Memory.Store
  readonly project?: string
  readonly text: string
  /** The user's own words the fact rests on. */
  readonly quote: string
}

export type Candidate = {
  readonly id: string
  readonly kind: Kind
  /** The skill's name; for a fact, its text. */
  readonly name: string
  /**
   * The full SKILL.md this candidate would leave on disk, and the hash of the file it was written against. For a fact it
   * is a preview of the store file; approving a fact adds the line to the file as it is then, not to this copy.
   */
  readonly proposal: { readonly content: string; readonly baseHash: string | null }
  readonly fact?: FactInfo
  /** For a support file: its path inside the skill. */
  readonly file?: string
  /** The candidate removes that file. */
  readonly remove?: boolean
  /** For a project skill: the slug of the project it belongs to. */
  readonly projectKey?: string
  /** The project the session ran in (its folder name), where it was known when the candidate was staged. */
  readonly project?: string
  /** The user edited the proposal before deciding. */
  readonly edited?: number
  readonly why: string
  readonly evidence: readonly Evidence[]
  readonly source: Source
  state: State
  readonly checks: { readonly lint: Lint.Result; readonly scan: readonly string[] }
  readonly created: number
  decided?: number
  decidedBy?: "user" | "verified-request" | "auto"
  ledgerEntry?: string
  reason?: string
}

/** `duplicate`: the same proposal was already waiting; `candidate` is that older one, not what was just passed in. */
export type Staged = { readonly ok: true; readonly candidate: Candidate; readonly duplicate?: boolean } | { readonly ok: false; readonly reason: string }

/** `projectKey` is the slug of the project a skill belongs to; without it the skill is global. */
export type Input = { readonly projectKey?: string } & (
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
  | {
      readonly kind: "skill_file"
      readonly name: string
      /** `references/`, `templates/` or `scripts/` plus a file name. */
      readonly file: string
      /** The whole new text, or null to remove the file. */
      readonly content: string | null
    }
)

/** Limits of one support file and of one skill's support files. A load lists at most ten files. */
export const SUPPORT_FILE_MAX = 20_000
export const SUPPORT_FILES_MAX = 10
export const SUPPORT_TOTAL_MAX = 60_000

export const EXPIRE_DAYS = 30

/** The ledger target a candidate writes to. */
export const targetOf = (candidate: Candidate) =>
  candidate.fact ? Memory.target({ store: candidate.fact.store, project: candidate.fact.project }) : Home.skillTarget(refOf(candidate), candidate.file)

/** The skill a candidate or an input is about. */
export const refOf = (value: { readonly name: string; readonly projectKey?: string }): Home.Ref =>
  value.projectKey ? { name: value.name, project: value.projectKey } : { name: value.name }

/** The skill a ledger target belongs to, or undefined for a fact file and for the archive. */
export const skillOf = (target: string) => {
  const parsed = Home.parseSkillTarget(target)
  return parsed && !parsed.archived ? parsed.ref.name : undefined
}

// --- skills on disk ------------------------------------------------------------------------------------------------

export type SkillFile = {
  readonly name: string
  /** The project slug of a project skill. */
  readonly project?: string
  readonly description: string
  readonly body: string
  readonly path: string
  readonly text: string
}

const readSkills = async (home: Home.Info, root: string, project: string | undefined): Promise<SkillFile[]> => {
  const names = (await readdir(path.join(home.root, ...root.split("/"))).catch(() => [] as string[])).filter((name) => Home.SKILL_NAME.test(name))
  const found = await Promise.all(
    names.sort().map(async (name) => {
      const file = path.join(home.root, ...root.split("/"), name, "SKILL.md")
      const text = await Home.readText(file)
      const parsed = text === undefined ? undefined : Lint.parse(text)
      if (text === undefined || !parsed) return []
      return [{ name, ...(project ? { project } : {}), description: parsed.data.description ?? "", body: parsed.body, path: file, text }]
    }),
  )
  return found.flat()
}

const projectSlugs = async (home: Home.Info, archived: boolean) =>
  (await readdir(path.join(home.root, ...(archived ? ["archive", "projects"] : ["projects"]))).catch(() => [] as string[]))
    .filter((name) => Home.PROJECT_SLUG.test(name))
    .sort()

/** The global learned skills. */
export const skills = (home: Home.Info) => readSkills(home, "skills", undefined)

/** Every learned skill, global first, then each project's. With `archived`, the ones in the archive instead. */
export async function allSkills(home: Home.Info, archived = false): Promise<SkillFile[]> {
  const prefix = archived ? "archive/" : ""
  const projects = await Promise.all(
    (await projectSlugs(home, archived)).map((project) => readSkills(home, `${prefix}projects/${project}/skills`, project)),
  )
  return [...(await readSkills(home, `${prefix}skills`, undefined)), ...projects.flat()]
}

/** The skills a session in a project sees: the global ones and that project's, which wins on a name clash. */
export async function visible(home: Home.Info, project: string | undefined): Promise<SkillFile[]> {
  const own = project && Home.PROJECT_SLUG.test(project) ? await readSkills(home, `projects/${project}/skills`, project) : []
  const names = new Set(own.map((skill) => skill.name))
  return [...(await skills(home)).filter((skill) => !names.has(skill.name)), ...own].sort((a, b) => a.name.localeCompare(b.name))
}

/** Which skill a bare name means in a project: the project's own when it has one, else the global one. */
export async function resolveRef(home: Home.Info, name: string, project: string | undefined, archived = false): Promise<Home.Ref> {
  if (!project || !Home.PROJECT_SLUG.test(project) || !Home.SKILL_NAME.test(name)) return { name }
  const own = { name, project }
  const found = await Home.readText(path.join(home.root, ...Home.skillDir(own, archived).split("/"), "SKILL.md"))
  return found === undefined ? { name } : own
}

/** The support files a skill has, as paths inside it. */
export async function supportFiles(home: Home.Info, skill: string | Home.Ref): Promise<string[]> {
  const dir = path.join(home.root, ...Home.skillDir(skill).split("/"))
  return (await Ledger.listFiles(dir))
    .map((file) => path.relative(dir, file).split(path.sep).join("/"))
    .filter(Home.isSupportFile)
    .sort()
}

/** Why `content` cannot be a support file of this skill, or undefined. Checked when staged, edited and approved. */
async function supportProblem(home: Home.Info, skill: Home.Ref, file: string, content: string) {
  if (content.length > SUPPORT_FILE_MAX) return `\`${file}\` is ${content.length} characters; a support file is at most ${SUPPORT_FILE_MAX}.`
  if (content.includes("\0")) return "A support file is text."
  const others = (await supportFiles(home, skill)).filter((item) => item !== file)
  if (others.length >= SUPPORT_FILES_MAX) return `Skill \`${skill.name}\` already has ${others.length} support files; the limit is ${SUPPORT_FILES_MAX}.`
  const sizes = await Promise.all(others.map(async (item) => (await Home.readText(Home.absolute(home, Home.skillTarget(skill, item))))?.length ?? 0))
  const total = sizes.reduce((sum, size) => sum + size, content.length)
  if (total > SUPPORT_TOTAL_MAX) return `The support files of \`${skill.name}\` would hold ${total} characters; the limit is ${SUPPORT_TOTAL_MAX}.`
  return undefined
}

/** What makes a support file one to read before approving. A script always is: it is kept as data, but someone may run it. */
const supportFlags = (file: string, content: string) => [...Scan.risky(content), ...(file.startsWith("scripts/") ? ["script"] : [])]

// --- pin and lock --------------------------------------------------------------------------------------------------

type Flags = Record<string, { pinned?: boolean; locked?: boolean; hidden?: boolean }>
const flagsFile = (home: Home.Info) => Home.state(home, "flags.json")

export const flags = (home: Home.Info) => Home.readJson<Flags>(flagsFile(home), {})

/**
 * `locked` blocks every write to a skill; `pinned` blocks deleting it; `hidden` takes a rolled-back skill out of the
 * Memory list. All survive restarts and rollbacks. A change of `pinned` or `locked` is recorded in the ledger, with no
 * target (it touches no file) so it never becomes the newest entry of a skill's file.
 */
export function setFlag(home: Home.Info, skill: string | Home.Ref, flag: "pinned" | "locked" | "hidden", value: boolean) {
  assertRef(Home.ref(skill))
  const name = Home.refKey(skill)
  return Ledger.withLock(home, async () => {
    const all = await flags(home)
    const before = Boolean(all[name]?.[flag])
    const next = { ...all, [name]: { ...all[name], [flag]: value } }
    if (!next[name]!.pinned && !next[name]!.locked && !next[name]!.hidden) delete next[name]
    await Home.writeAtomic(flagsFile(home), JSON.stringify(next, null, 2))
    if (flag !== "hidden" && before !== value)
      await Ledger.append(home, {
        actor: "user",
        action: flag === "pinned" ? (value ? "pin" : "unpin") : value ? "lock" : "unlock",
        target: "",
        before: null,
        after: null,
        note: name,
      })
  })
}

/** Names reach the filesystem, so both parts of a reference are checked before any path is built from them. */
export function assertRef(ref: Home.Ref) {
  if (!Home.SKILL_NAME.test(ref.name) || ref.name.length > Lint.NAME_MAX) throw new Ledger.Refusal("missing", `\`${ref.name}\` is not a valid skill name.`)
  if (ref.project !== undefined && !Home.PROJECT_SLUG.test(ref.project)) throw new Ledger.Refusal("missing", `\`${ref.project}\` is not a project.`)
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

// --- the archive ---------------------------------------------------------------------------------------------------

/**
 * Moves every file of a skill between its live folder and `archive/`, as one ledger group: the copies first, then the
 * originals, `SKILL.md` last. Nothing is deleted for good: rolling back any entry of the group moves it all back. An
 * older archived copy of the same skill is replaced; its text stays in the ledger.
 */
function move(
  home: Home.Info,
  skill: Home.Ref,
  direction: "archive" | "unarchive",
  options: { actor: Ledger.Actor; note?: string; absorbedInto?: string; guard?: () => Promise<Ledger.Refusal | undefined> },
) {
  assertRef(skill)
  const source = Home.skillDir(skill, direction === "unarchive")
  const destination = Home.skillDir(skill, direction === "archive")
  const filesOf = async (dir: string) =>
    (await Ledger.listFiles(path.join(home.root, ...dir.split("/"))))
      .map((file) => Home.relative(home, file).slice(dir.length + 1))
      .sort((a, b) => Number(a === "SKILL.md") - Number(b === "SKILL.md") || a.localeCompare(b))
  return Ledger.writeGroup(home, async () => {
    const files = await filesOf(source)
    if (!files.includes("SKILL.md"))
      throw new Ledger.Refusal("missing", direction === "archive" ? `There is no learned skill \`${skill.name}\`.` : `There is no archived skill \`${skill.name}\`.`)
    const flag = (await flags(home))[Home.refKey(skill)]
    if (flag?.locked) throw new Ledger.Refusal("locked", `Skill \`${skill.name}\` is locked; unlock it before changing it.`)
    if (flag?.pinned && direction === "archive") throw new Ledger.Refusal("pinned", `Skill \`${skill.name}\` is pinned and cannot be archived.`)
    const refused = await options.guard?.()
    if (refused) throw refused
    const existing = await filesOf(destination)
    if (direction === "unarchive" && existing.includes("SKILL.md"))
      throw new Ledger.Refusal("exists", `A learned skill \`${skill.name}\` already exists; the archived one stays in the archive.`)
    const meta = { actor: options.actor, move: direction, note: options.note, absorbedInto: options.absorbedInto }
    const copies = await Promise.all(
      files.map(async (file): Promise<Ledger.Change> => ({
        ...meta,
        target: `${destination}/${file}`,
        content: await Home.readText(Home.absolute(home, `${source}/${file}`)) ?? "",
        action: existing.includes(file) ? "patch" : "create",
      })),
    )
    const removals = [...existing.filter((file) => !files.includes(file)).map((file) => `${destination}/${file}`), ...files.map((file) => `${source}/${file}`)]
    return [...copies, ...removals.map((target): Ledger.Change => ({ ...meta, target, content: null, action: "delete" }))]
  })
}

/** Archives a skill and returns the ledger entry of its removed `SKILL.md`, the one to roll back. */
export async function archive(
  home: Home.Info,
  skill: string | Home.Ref,
  options: { actor: Ledger.Actor; note?: string; absorbedInto?: string; guard?: () => Promise<Ledger.Refusal | undefined> },
) {
  const ref = Home.ref(skill)
  const entries = await move(home, ref, "archive", options)
  return entries.find((entry) => entry.target === Home.skillTarget(ref))!
}

/** Brings an archived skill back and returns the ledger entry of its restored `SKILL.md`. */
export async function unarchive(home: Home.Info, skill: string | Home.Ref, actor: Ledger.Actor = "user") {
  const ref = Home.ref(skill)
  const entries = await move(home, ref, "unarchive", { actor })
  return entries.find((entry) => entry.target === Home.skillTarget(ref))!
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
  // What the user refused, and every decided fact, stays: automatic mode must not bring it back later.
  const old = (await list(home)).filter(
    (item) => !item.fact && item.edited === undefined && item.state !== "staged" && item.state !== "rejected" && item.state !== "rolled_back" && now - (item.decided ?? item.created) > KEEP_DECIDED_DAYS * 86_400_000,
  )
  await Promise.all(old.map((item) => rm(candidateFile(home, item.id), { force: true })))
  return old.length
}

/** One maintenance pass: expire the stale, then drop the long decided. */
export async function sweep(home: Home.Info, now = Date.now()) {
  return { expired: await expire(home, now), pruned: await prune(home, now) }
}

function build(input: Exclude<Input, { kind: "skill_file" }>, current: string | undefined): { content: string } | { reason: string } {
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
  meta: { why: string; evidence: readonly Evidence[]; source: Source; project?: string },
): Promise<Staged> {
  if (!Home.SKILL_NAME.test(input.name) || input.name.length > Lint.NAME_MAX)
    return Promise.resolve({ ok: false, reason: `Skill name must be lowercase-hyphen, at most ${Lint.NAME_MAX} characters.` })
  if (input.projectKey !== undefined && !Home.PROJECT_SLUG.test(input.projectKey))
    return Promise.resolve({ ok: false, reason: `\`${input.projectKey}\` is not a project.` })
  if (input.kind === "skill_file") return stageFile(home, input, meta)
  return Ledger.withLock(home, async (): Promise<Staged> => {
    const ref = refOf(input)
    const flag = (await flags(home))[Home.refKey(ref)]
    if (flag?.locked) return { ok: false, reason: `Skill \`${input.name}\` is locked; nothing may change it.` }

    const current = await Home.readText(Home.skillFile(home, ref))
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
      (item) => item.name === input.name && item.projectKey === input.projectKey && item.proposal.content === built.content && item.proposal.baseHash === baseHash,
    )
    if (duplicate) return { ok: true, candidate: duplicate, duplicate: true }

    const candidate: Candidate = {
      id: Ledger.newID("c"),
      kind: input.kind,
      name: input.name,
      ...(input.projectKey ? { projectKey: input.projectKey } : {}),
      proposal: { content: built.content, baseHash },
      project: meta.project,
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

function stageFile(
  home: Home.Info,
  input: Extract<Input, { kind: "skill_file" }>,
  meta: { why: string; evidence: readonly Evidence[]; source: Source; project?: string },
): Promise<Staged> {
  const ref = refOf(input)
  if (!Home.isSupportFile(input.file))
    return Promise.resolve({ ok: false, reason: "A support file is `references/<name>`, `templates/<name>` or `scripts/<name>`." })
  return Ledger.withLock(home, async (): Promise<Staged> => {
    if ((await flags(home))[Home.refKey(ref)]?.locked) return { ok: false, reason: `Skill \`${input.name}\` is locked; nothing may change it.` }
    if ((await Home.readText(Home.skillFile(home, ref))) === undefined) return { ok: false, reason: `There is no learned skill \`${input.name}\` to add a file to.` }

    const current = await Home.readText(Home.absolute(home, Home.skillTarget(ref, input.file)))
    if (input.content === null && current === undefined) return { ok: false, reason: `Skill \`${input.name}\` has no file \`${input.file}\`.` }
    if (input.content === current) return { ok: false, reason: `\`${input.file}\` already holds exactly this text.` }
    // The reviewer never sees what a support file holds, so it may only add one.
    if (meta.source === "review" && current !== undefined) return { ok: false, reason: `\`${input.file}\` exists; a review only adds new files.` }

    const content = input.content ?? ""
    const findings = Scan.scan(`${content}\n${meta.why}\n${meta.evidence.map((item) => item.why).join("\n")}`)
    if (findings.length > 0) {
      const rules = findings.map((finding) => `${finding.kind}:${finding.rule}`)
      await Ledger.appendRejection(home, { rules, note: `file ${input.file} of ${input.name} dropped by the safety scan` })
      return { ok: false, reason: `Rejected by the safety scan (${rules.join(", ")}). Rewrite the text without those patterns.` }
    }
    const problem = input.content === null ? undefined : await supportProblem(home, ref, input.file, content)
    if (problem) return { ok: false, reason: problem }

    const baseHash = current === undefined ? null : Ledger.sha256(current)
    const remove = input.content === null
    const duplicate = (await list(home, "staged")).find(
      (item) =>
        item.name === input.name && item.projectKey === input.projectKey && item.file === input.file && Boolean(item.remove) === remove && item.proposal.content === content && item.proposal.baseHash === baseHash,
    )
    if (duplicate) return { ok: true, candidate: duplicate, duplicate: true }

    const candidate: Candidate = {
      id: Ledger.newID("c"),
      kind: "skill_file",
      name: input.name,
      ...(input.projectKey ? { projectKey: input.projectKey } : {}),
      file: input.file,
      ...(remove ? { remove: true } : {}),
      proposal: { content, baseHash },
      project: meta.project,
      why: meta.why,
      evidence: meta.evidence,
      source: meta.source,
      state: "staged",
      checks: { lint: { errors: [], warnings: [] }, scan: remove ? [] : supportFlags(input.file, content) },
      created: Date.now(),
    }
    await save(home, candidate)
    return { ok: true, candidate }
  })
}

export async function diff(home: Home.Info, candidate: Candidate) {
  const target = targetOf(candidate)
  const current = await Home.readText(Home.absolute(home, target))
  return Diff.unified(current ?? null, candidate.proposal.content, target)
}

type DecidedBy = NonNullable<Candidate["decidedBy"]>

const NOTES: Partial<Record<DecidedBy, string>> = {
  "verified-request": "applied at once on an explicit request verified against the user's message",
  auto: "applied automatically",
}

/** Writes an approved candidate: guard, ledger entry, then the file, all under the tree lock. */
export async function approve(home: Home.Info, id: string, decidedBy: DecidedBy = "user") {
  const candidate = await get(home, id)
  if (!candidate) throw new Ledger.Refusal("missing", `No candidate ${id}.`)
  if (candidate.state !== "staged") throw new Ledger.Refusal("stale", `Candidate ${id} is already ${candidate.state}.`)
  if (candidate.fact) return approveFact(home, candidate, candidate.fact, decidedBy)
  const file = candidate.file
  const ref = refOf(candidate)
  const stale = guardFor(home, Home.refKey(ref), { baseHash: candidate.proposal.baseHash })!
  const entry = await Ledger.write(home, {
    target: targetOf(candidate),
    content: candidate.remove ? null : candidate.proposal.content,
    // The ledger names who wrote the text, not who approved it: the user's click is recorded on the candidate.
    actor: candidate.source === "review" ? "review" : "agent",
    action: candidate.remove ? "delete" : candidate.kind === "skill_create" || (file !== undefined && candidate.proposal.baseHash === null) ? "create" : "patch",
    candidate: candidate.id,
    note: NOTES[decidedBy],
    ...(decidedBy === "auto" ? { auto: true } : {}),
    guard:
      file === undefined
        ? stale
        : async (current) => {
            const refusal = await stale(current)
            if (refusal) return refusal
            // The skill may have been archived, or its other files grown, since this was proposed.
            if ((await Home.readText(Home.skillFile(home, ref))) === undefined)
              return new Ledger.Refusal("missing", `There is no learned skill \`${candidate.name}\` any more.`)
            const problem = candidate.remove ? undefined : await supportProblem(home, ref, file, candidate.proposal.content)
            return problem ? new Ledger.Refusal("rejected", problem) : undefined
          },
  })
  candidate.state = "applied"
  candidate.decided = entry.ts
  candidate.decidedBy = decidedBy
  candidate.ledgerEntry = entry.id
  await save(home, candidate)
  return { candidate, entry }
}

/**
 * Adds an approved fact to its store. The store file is rebuilt under the lock from the file as it is now, so approving
 * two facts in a row works, and the routing, duplicate and budget checks run again against what is on disk.
 */
async function approveFact(home: Home.Info, candidate: Candidate, fact: FactInfo, decidedBy: DecidedBy) {
  const place: Memory.Place = { store: fact.store, project: fact.project }
  const target = Memory.target(place)
  const exists = (await Home.readText(Home.absolute(home, target))) !== undefined
  const entry = await Ledger.write(home, {
    target,
    content: async () => {
      const built = Memory.add(place, fact.text, await Memory.all(home))
      if (!built.ok) throw new Ledger.Refusal("rejected", built.reason)
      return built.content
    },
    actor: candidate.source === "review" ? "review" : "agent",
    action: exists ? "patch" : "create",
    candidate: candidate.id,
    note: NOTES[decidedBy],
    ...(decidedBy === "auto" ? { auto: true } : {}),
  })
  const saved: Candidate = { ...candidate, state: "applied", decided: entry.ts, decidedBy, ledgerEntry: entry.id }
  await save(home, saved)
  return { candidate: saved, entry }
}

/** The folder of a skill inside the learned root, with the slash. */
const folderOf = (target: string) => {
  const parsed = Home.parseSkillTarget(target)
  return parsed ? target.slice(0, target.length - parsed.file.length) : undefined
}

/**
 * Whether the user had a say about what a candidate would write, so it must wait for them. For a fact: the same fact was
 * decided before. For a skill: the user undid, edited, deleted or rejected something of it (or the curator put it away).
 * The wording of a second proposal is never the same, so a skill is judged by its history, not by its text.
 */
async function touched(home: Home.Info, candidate: Candidate) {
  const others = (await list(home)).filter((other) => other.id !== candidate.id && other.state !== "staged")
  if (candidate.fact) return others.some((other) => other.fact && Memory.sameFact(other.fact.text, candidate.fact!.text))
  const ref = Home.refKey(refOf(candidate))
  const refused = (other: Candidate) => other.state === "rejected" || other.state === "rolled_back" || other.edited !== undefined
  if (others.some((other) => !other.fact && Home.refKey(refOf(other)) === ref && refused(other))) return true
  const folder = folderOf(targetOf(candidate))!
  return (await Ledger.read(home)).some(
    (entry) => entry.target.startsWith(folder) && (entry.actor === "user" || entry.rollbackOf !== undefined || entry.move === "archive"),
  )
}

/**
 * In `apply: "auto"` mode a freshly staged candidate that raised no flag is applied at once, through the same checks,
 * ledger and rollback as a click. It stays staged, for the user, when the mode is `ask`, when the scan or the lint
 * flagged it, when the write is refused or fails (a locked skill, a full store, a file that changed, a busy lock), when
 * it removes a file, when it was already waiting, when the user edited it, and when the user had a say about it before.
 */
export async function autoApply(home: Home.Info, staged: Extract<Staged, { ok: true }>) {
  const candidate = staged.candidate
  if (staged.duplicate || candidate.edited !== undefined || candidate.state !== "staged" || candidate.remove) return undefined
  if (candidate.checks.scan.length > 0 || candidate.checks.lint.errors.length > 0) return undefined
  // Whatever fails here, the proposal is already in the inbox: it waits there instead of turning into an error.
  return Promise.resolve()
    .then(async () => {
      if ((await config(home)).apply !== "auto" || (await touched(home, candidate))) return undefined
      return approve(home, candidate.id, "auto")
    })
    .catch(() => undefined)
}

/**
 * Whether a later change of the same file exists, or, for the creation of a skill, of any of its files: rolling the
 * entry back now would take that change with it.
 */
export function superseded(entries: readonly Ledger.Entry[], entry: Ledger.Entry) {
  // The other files moved or removed in the same operation are part of the entry, not a later change.
  const after = entries.slice(entries.findIndex((item) => item.id === entry.id) + 1).filter((item) => !entry.group || item.group !== entry.group)
  // A later change that was rolled back again, and that rollback, leave nothing behind. Newest first, so that a rollback
  // of a rollback brings the change back.
  const ids = new Set(after.map((item) => item.id))
  const cancelled = new Set<string>()
  const later = after.toReversed().filter((item) => {
    if (cancelled.has(item.id)) return false
    if (!item.rollbackOf || !ids.has(item.rollbackOf)) return true
    cancelled.add(item.rollbackOf)
    return false
  })
  const folder = entry.before === null && entry.target.endsWith("/SKILL.md") ? folderOf(entry.target) : undefined
  return later.some((item) => item.target === entry.target || (folder !== undefined && item.target.startsWith(folder)))
}

/**
 * `/learn rollback`: a ledger rollback, except for a fact that was saved automatically. A rollback would drop every line
 * the store got after it, so only that fact is removed.
 */
export async function takeBack(home: Home.Info, entryID: string) {
  const entry = (await Ledger.read(home)).find((item) => item.id === entryID)
  const candidate = entry?.auto && entry.candidate ? await get(home, entry.candidate) : undefined
  if (!candidate?.fact) return rollback(home, entryID)
  const place: Memory.Place = { store: candidate.fact.store, project: candidate.fact.project }
  const removed = await removeFact(home, place, candidate.fact.text)
  await save(home, { ...candidate, state: "rolled_back" })
  return removed
}

/**
 * The window's roll back, from a notice or from the history. An automatic change was never looked at, so a click on it
 * must not take a later change of the same skill with it.
 */
export async function undo(home: Home.Info, entryID: string) {
  const entries = await Ledger.read(home)
  const entry = entries.find((item) => item.id === entryID)
  if (entry?.auto && Home.parseSkillTarget(entry.target) && superseded(entries, entry))
    throw new Ledger.Refusal("stale", "The skill changed again after this; undo the later change first, or use /learn rollback.")
  return takeBack(home, entryID)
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
export async function remember(home: Home.Info, input: Input, meta: { why: string; evidence: readonly Evidence[]; project?: string }) {
  const staged = await stage(home, input, { ...meta, source: "explicit-request" })
  if (!staged.ok) return staged
  return { ok: true as const, ...(await approve(home, staged.candidate.id, "verified-request")) }
}

/**
 * A delete is a move to the archive: `unarchive` or a rollback brings the skill back. `absorbedInto` names the learned
 * skill that now covers the same class of task, and is kept in the ledger.
 */
export async function forget(home: Home.Info, skill: string | Home.Ref, by: "user" | "agent" = "user", options: { absorbedInto?: string } = {}) {
  const ref = Home.ref(skill)
  assertRef(ref)
  if ((await Home.readText(Home.skillFile(home, ref))) === undefined) throw new Ledger.Refusal("missing", `There is no learned skill \`${ref.name}\`.`)
  const into = options.absorbedInto
  if (into !== undefined) {
    // A project skill may be absorbed by one of its project or by a global one; a global skill only by a global one.
    const other = await resolveRef(home, into, ref.project)
    if (Home.refKey(other) === Home.refKey(ref) || !Home.SKILL_NAME.test(into) || (await Home.readText(Home.skillFile(home, other))) === undefined)
      throw new Ledger.Refusal("missing", `\`${into}\` is not another learned skill, so \`${ref.name}\` cannot be absorbed into it.`)
  }
  return archive(home, ref, {
    actor: by,
    absorbedInto: into,
    note: by === "agent" ? "forgotten at once on an explicit request verified against the user's message" : undefined,
  })
}

export async function rollback(home: Home.Info, entryID: string) {
  if (!Home.ENTRY_ID.test(entryID)) throw new Ledger.Refusal("unknown-entry", `\`${entryID}\` is not a ledger entry ID.`)
  const entry = (await Ledger.read(home)).find((item) => item.id === entryID)
  // Taking a skill's creation back takes its support files with it: a later skill of the same name must not find them.
  const parsed = entry ? Home.parseSkillTarget(entry.target) : undefined
  const removesSkill = parsed && !parsed.archived && !entry!.group && parsed.file === "SKILL.md" && entry!.before === null
  const done = await Ledger.rollback(home, entryID, {
    also: removesSkill
      ? async () =>
          (await supportFiles(home, parsed.ref)).map((file) => ({ target: Home.skillTarget(parsed.ref, file), content: null, actor: "user" as const, action: "rollback" as const }))
      : undefined,
    guard: (target) => {
      const parsed = Home.parseSkillTarget(target)
      return parsed ? guardFor(home, Home.refKey(parsed.ref), {}) : undefined
    },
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
  // A fact about the user is always read and approved on its own, so it is never part of a bulk approval.
  const eligible = staged.filter((item) => item.source === "review" && item.checks.scan.length === 0 && !item.fact)
  const skipped = staged.filter((item) => !eligible.includes(item)).map((item) => ({ id: item.id, ok: false, message: `not applied in bulk (${item.fact ? "a fact is approved on its own" : item.source === "review" ? `flagged ${item.checks.scan.join(", ")}` : `proposed by the assistant`}); read it with /learn show and approve it by id` }))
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

/** Estimated review tokens counted so far today. */
export async function used(home: Home.Info, now = Date.now()) {
  return (await usageToday(Home.state(home, "usage.json"), now)).tokens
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

// --- facts ---------------------------------------------------------------------------------------------------------

/** Lines of text a skill says (its description and every body line), to tell a fact from a lesson a skill already holds. */
const lines = (text: string) => text.split("\n").map((line) => line.replace(/^[\s>*#-]+/, "").trim()).filter((line) => line.length >= 12)

export type StageFact = { readonly store: Memory.Store; readonly project?: string; readonly text: string; readonly quote: string }

/**
 * Checks a fact and, when it passes, stages it. A fact passes the routing rule (`Memory.check`), is not already saved in
 * any store, not already waiting, and not already said by a skill (a lesson about how to work is a skill, and a skill
 * wins). The checks and the write run under the tree lock.
 */
export function stageFact(
  home: Home.Info,
  input: StageFact,
  meta: { why: string; evidence: readonly Evidence[]; source: Source; project?: string },
): Promise<Staged> {
  const place: Memory.Place = { store: input.store, project: input.project }
  if (input.store === "project" && !(input.project && Home.PROJECT_SLUG.test(input.project)))
    return Promise.resolve({ ok: false, reason: "A project fact needs the project it belongs to." })
  return Ledger.withLock(home, async (): Promise<Staged> => {
    const text = input.text.replace(/\s+/g, " ").trim()
    const findings = Scan.scan(`${text}\n${input.quote}\n${meta.why}`)
    if (findings.length > 0) {
      const rules = findings.map((finding) => `${finding.kind}:${finding.rule}`)
      await Ledger.appendRejection(home, { rules, note: `fact for the ${input.store} store dropped by the safety scan` })
      return { ok: false, reason: `Rejected by the safety scan (${rules.join(", ")}).` }
    }
    const waiting = (await list(home, "staged")).find((item) => item.fact && Memory.sameFact(item.fact.text, text))
    if (waiting) return { ok: true, candidate: waiting, duplicate: true }

    const built = Memory.add(place, text, await Memory.all(home))
    if (!built.ok) return { ok: false, reason: built.reason }

    const covered = [...(await visible(home, input.project)).map((skill) => ({ name: skill.name, said: [skill.description, ...lines(skill.body)] })), ...(await list(home, "staged")).flatMap((item) => (item.fact ? [] : [{ name: item.name, said: lines(item.proposal.content) }]))].find((skill) =>
      skill.said.some((line) => Memory.overlaps(line, text)),
    )
    if (covered) return { ok: false, reason: `Skill \`${covered.name}\` already says this; a lesson about how to work is kept in one place, the skill.` }

    const current = await Home.readText(Home.absolute(home, Memory.target(place)))
    const candidate: Candidate = {
      id: Ledger.newID("c"),
      kind: "fact",
      name: built.text,
      proposal: { content: built.content, baseHash: current === undefined ? null : Ledger.sha256(current) },
      fact: { store: input.store, project: input.project, text: built.text, quote: input.quote.trim() },
      project: meta.project,
      why: meta.why,
      evidence: meta.evidence,
      source: meta.source,
      state: "staged",
      checks: { lint: { errors: [], warnings: [] }, scan: Scan.risky(built.text) },
      created: Date.now(),
    }
    await save(home, candidate)
    return { ok: true, candidate }
  })
}

/** An explicit "remember" of a fact, whose trigger the caller has verified: staged and applied in one step. */
export async function rememberFact(home: Home.Info, input: StageFact, meta: { why: string; evidence: readonly Evidence[]; project?: string }) {
  const staged = await stageFact(home, input, { ...meta, source: "explicit-request" })
  if (!staged.ok) return staged
  // The user asked for these words, not for those of a similar proposal that was still waiting.
  if (staged.duplicate && staged.candidate.fact?.text !== input.text) {
    await reject(home, staged.candidate.id)
    return rememberFact(home, input, meta)
  }
  return { ok: true as const, ...(await approve(home, staged.candidate.id, "verified-request")) }
}

/** Replaces one fact of a store, as the user's own edit. The new text goes through the same rule as a proposal. */
export function editFact(home: Home.Info, place: Memory.Place, old: string, text: string) {
  return Ledger.write(home, {
    target: Memory.target(place),
    content: async (current) => {
      const facts = Memory.parse(current ?? "")
      const at = facts.indexOf(old)
      if (at === -1) throw new Ledger.Refusal("stale", "That fact changed or is gone; reload Memory.")
      const others = (await Memory.all(home)).map((entry) => ({ ...entry, facts: entry.target === Memory.target(place) ? facts.filter((_, i) => i !== at) : entry.facts }))
      const verdict = Memory.check(place, text, others)
      if (!verdict.ok) throw new Ledger.Refusal("rejected", verdict.reason)
      const next = facts.map((fact, i) => (i === at ? verdict.text : fact))
      if (Memory.size(next) > Memory.BUDGET[place.store])
        throw new Ledger.Refusal("rejected", `The ${place.store} store would use ${Memory.size(next)} of ${Memory.BUDGET[place.store]} characters.`)
      return Memory.render(next)
    },
    actor: "user",
    action: "patch",
  })
}

/** Removes one fact of a store, as the user's own decision. The file goes with its last fact; the ledger keeps the text. */
export function removeFact(home: Home.Info, place: Memory.Place, text: string) {
  return Ledger.write(home, {
    target: Memory.target(place),
    content: (current) => {
      const facts = Memory.parse(current ?? "")
      if (!facts.includes(text)) throw new Ledger.Refusal("stale", "That fact changed or is gone; reload Memory.")
      const next = facts.filter((fact) => fact !== text)
      return next.length === 0 ? null : Memory.render(next)
    },
    actor: "user",
    action: "delete",
  })
}

// --- editing -------------------------------------------------------------------------------------------------------

/** Checks the whole text of a SKILL.md a person wrote; returns the lint result or the reason it cannot be saved. */
function checkSkillText(name: string, content: string): { ok: true; lint: Lint.Result } | { ok: false; reason: string } {
  const findings = Scan.scan(content)
  if (findings.length > 0) return { ok: false, reason: `Rejected by the safety scan (${findings.map((item) => `${item.kind}:${item.rule}`).join(", ")}).` }
  const lint = Lint.skill(name, content)
  if (lint.errors.length > 0) return { ok: false, reason: `Lint failed: ${lint.errors.join("; ")}` }
  return { ok: true, lint }
}

/**
 * The user's edit of a staged candidate before deciding. For a skill `content` is the whole SKILL.md; for a fact it is the
 * one line. The checks run again, and the candidate stays staged: editing is not approving.
 */
export function editCandidate(home: Home.Info, id: string, content: string) {
  return Ledger.withLock(home, async () => {
    const candidate = await get(home, id)
    if (!candidate) throw new Ledger.Refusal("missing", `No candidate ${id}.`)
    if (candidate.state !== "staged") throw new Ledger.Refusal("stale", `Candidate ${id} is already ${candidate.state}.`)
    if (candidate.fact) {
      const place: Memory.Place = { store: candidate.fact.store, project: candidate.fact.project }
      const built = Memory.add(place, content, await Memory.all(home))
      if (!built.ok) throw new Ledger.Refusal("rejected", built.reason)
      const saved: Candidate = {
        ...candidate,
        name: built.text,
        fact: { ...candidate.fact, text: built.text },
        proposal: { ...candidate.proposal, content: built.content },
        checks: { lint: candidate.checks.lint, scan: Scan.risky(built.text) },
        edited: Date.now(),
      }
      await save(home, saved)
      return saved
    }
    if (candidate.file !== undefined) {
      if (candidate.remove) throw new Ledger.Refusal("rejected", "A removal has no text to edit.")
      const findings = Scan.scan(content)
      if (findings.length > 0) throw new Ledger.Refusal("rejected", `Rejected by the safety scan (${findings.map((item) => `${item.kind}:${item.rule}`).join(", ")}).`)
      const problem = await supportProblem(home, refOf(candidate), candidate.file, content)
      if (problem) throw new Ledger.Refusal("rejected", problem)
      const saved: Candidate = {
        ...candidate,
        proposal: { ...candidate.proposal, content },
        checks: { lint: candidate.checks.lint, scan: supportFlags(candidate.file, content) },
        edited: Date.now(),
      }
      await save(home, saved)
      return saved
    }
    const checked = checkSkillText(candidate.name, content.endsWith("\n") ? content : `${content}\n`)
    if (!checked.ok) throw new Ledger.Refusal("rejected", checked.reason)
    const text = content.endsWith("\n") ? content : `${content}\n`
    const saved: Candidate = {
      ...candidate,
      proposal: { ...candidate.proposal, content: text },
      checks: { lint: checked.lint, scan: Scan.risky(text) },
      edited: Date.now(),
    }
    await save(home, saved)
    return saved
  })
}

/** The user's edit of a learned skill, through the ledger like every change; a locked skill refuses it. */
export async function editSkill(home: Home.Info, skill: string | Home.Ref, content: string) {
  const ref = Home.ref(skill)
  assertRef(ref)
  const text = content.endsWith("\n") ? content : `${content}\n`
  const checked = checkSkillText(ref.name, text)
  if (!checked.ok) throw new Ledger.Refusal("rejected", checked.reason)
  if ((await Home.readText(Home.skillFile(home, ref))) === undefined) throw new Ledger.Refusal("missing", `There is no learned skill \`${ref.name}\`.`)
  return Ledger.write(home, { target: Home.skillTarget(ref), content: text, actor: "user", action: "patch", guard: guardFor(home, Home.refKey(ref), {}) })
}

// --- usage and review state ----------------------------------------------------------------------------------------

export type SkillUsage = Record<string, { uses: number; last: number }>
const usageFile = (home: Home.Info) => Home.state(home, "skill-usage.json")

export const usage = (home: Home.Info) => Home.readJsonLoose<SkillUsage>(usageFile(home), {})

/** Counts one load of a learned skill with the `skill` tool. A damaged file reads as empty: this is a statistic. */
export function recordUse(home: Home.Info, skill: string | Home.Ref, now = Date.now()) {
  const name = Home.refKey(skill)
  return Ledger.withLock(home, async () => {
    const all = await usage(home)
    await Home.writeAtomic(usageFile(home), JSON.stringify({ ...all, [name]: { uses: (all[name]?.uses ?? 0) + 1, last: now } }))
  })
}

export type ReviewState = { last?: number; candidates?: number; skipped?: "budget" | "off" | "interrupted" | "failed" }
const reviewFile = (home: Home.Info) => Home.state(home, "review.json")

export const reviewState = (home: Home.Info) => Home.readJsonLoose<ReviewState>(reviewFile(home), {})

export function markReview(home: Home.Info, state: ReviewState) {
  return Ledger.withLock(home, () => Home.writeAtomic(reviewFile(home), JSON.stringify(state)))
}

// --- configuration -------------------------------------------------------------------------------------------------

export const DEFAULT_INTERVAL = 10

export type Config = {
  /** Global switch: off, nothing learns and no tool answers. */
  enabled: boolean
  /** Automatic review in the background. The `/learn` command and the explicit tools work without it. */
  auto: boolean
  /** What happens to a change that passed every check: applied at once, or staged for the user to approve. */
  apply: "auto" | "ask"
  disabledDirectories: string[]
  /** `provider/model` of the review model; the environment variable wins over it. */
  reviewModel?: string
  /** Estimated review tokens per day; the environment variable wins over it. */
  dailyTokens?: number
  /** User turns between reviews for facts, and tool iterations between reviews for skills. */
  factInterval: number
  skillInterval: number
  /** The curator: the pass that archives learned skills nobody loads. */
  curator: { enabled: boolean; staleDays: number; archiveDays: number }
  curatorIntervalHours: number
}

export const CURATOR_DEFAULTS = { enabled: true, staleDays: 14, archiveDays: 30, intervalHours: 168 }

const configFile = (home: Home.Info) => path.join(home.root, "config.json")

/**
 * `learned/config.json`: a global switch and project directories that must never be learned from. A file that exists but
 * does not parse throws `Home.Corrupt` instead of reading as defaults: the privacy settings in it must not vanish quietly.
 */
export async function config(home: Home.Info): Promise<Config> {
  const file = configFile(home)
  const stored = await Home.readJson<unknown>(file, {})
  const bad = (why: string) => new Error(`${file} ${why}; fix or delete it.`)
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) throw bad("must be a JSON object")
  const {
    enabled = true,
    auto = true,
    apply = "auto",
    disabledDirectories = [],
    reviewModel,
    dailyTokens,
    factInterval = DEFAULT_INTERVAL,
    skillInterval = DEFAULT_INTERVAL,
    curator = {},
    curatorIntervalHours = CURATOR_DEFAULTS.intervalHours,
  } = stored as Record<string, unknown>
  if (typeof enabled !== "boolean") throw bad('has an "enabled" that is not true or false')
  if (typeof auto !== "boolean") throw bad('has an "auto" that is not true or false')
  if (apply !== "auto" && apply !== "ask") throw bad('has an "apply" that is not "auto" or "ask"')
  if (!Array.isArray(disabledDirectories) || disabledDirectories.some((dir) => typeof dir !== "string"))
    throw bad('has a "disabledDirectories" that is not a list of paths')
  if (reviewModel !== undefined && typeof reviewModel !== "string") throw bad('has a "reviewModel" that is not text')
  if (dailyTokens !== undefined && !(Number.isInteger(dailyTokens) && (dailyTokens as number) >= 0)) throw bad('has a "dailyTokens" that is not a non-negative integer')
  if (typeof curator !== "object" || curator === null || Array.isArray(curator)) throw bad('has a "curator" that is not an object')
  const {
    enabled: curate = CURATOR_DEFAULTS.enabled,
    staleDays = CURATOR_DEFAULTS.staleDays,
    archiveDays = CURATOR_DEFAULTS.archiveDays,
  } = curator as Record<string, unknown>
  if (typeof curate !== "boolean") throw bad('has a "curator.enabled" that is not true or false')
  for (const [key, value] of [
    ["factInterval", factInterval],
    ["skillInterval", skillInterval],
    ["curatorIntervalHours", curatorIntervalHours],
    ["curator.staleDays", staleDays],
    ["curator.archiveDays", archiveDays],
  ] as const)
    if (!Number.isInteger(value) || (value as number) < 1) throw bad(`has a "${key}" that is not a positive integer`)
  const directories = (disabledDirectories as string[]).map((dir) => {
    const expanded = dir === "~" ? homedir() : dir.startsWith("~/") ? path.join(homedir(), dir.slice(2)) : dir
    if (!path.isAbsolute(expanded)) throw bad(`has the relative path ${JSON.stringify(dir)} in "disabledDirectories"`)
    return path.resolve(expanded)
  })
  return {
    enabled,
    auto,
    apply,
    disabledDirectories: directories,
    reviewModel: reviewModel as string | undefined,
    dailyTokens: dailyTokens as number | undefined,
    factInterval: factInterval as number,
    skillInterval: skillInterval as number,
    curator: { enabled: curate, staleDays: staleDays as number, archiveDays: archiveDays as number },
    curatorIntervalHours: curatorIntervalHours as number,
  }
}

/** Changes some settings, keeping the rest of the file as it is. The values are checked by reading the result back. */
export function configure(
  home: Home.Info,
  patch: Partial<Omit<Config, "disabledDirectories" | "curator">> & {
    disabledDirectories?: readonly string[]
    curator?: Partial<Config["curator"]>
  },
) {
  return Ledger.withLock(home, async () => {
    const file = configFile(home)
    const stored = await Home.readJson<Record<string, unknown>>(file, {})
    const given = (value: object) => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined))
    const next = {
      ...stored,
      ...given(patch),
      // A patch of one curator setting must not drop the others.
      ...(patch.curator ? { curator: { ...(stored.curator as object | undefined), ...given(patch.curator) } } : {}),
    }
    await Home.writeAtomic(file, JSON.stringify(next, null, 2))
    try {
      return await config(home)
    } catch (error) {
      // Put the old file back: a setting that does not validate must not leave the privacy settings unreadable.
      await Home.writeAtomic(file, JSON.stringify(stored, null, 2))
      throw error
    }
  })
}

export const learnable = (settings: Config, directory: string) =>
  settings.enabled &&
  !settings.disabledDirectories.some((dir) => directory === dir || directory.startsWith(dir.endsWith("/") ? dir : `${dir}/`))
