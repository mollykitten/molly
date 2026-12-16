export * as Ledger from "./ledger.js"

import { createHash, randomBytes } from "node:crypto"
import { link, open, readdir, readFile, rename, rm, stat, utimes } from "node:fs/promises"
import path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { Home } from "./home.js"

export type Action =
  | "create"
  | "patch"
  | "delete"
  | "rollback"
  | "restore"
  | "snapshot"
  | "scan-reject"
  | "applied"
  // A flag change touches no file: the entry has no target and the skill's name in `note`.
  | "pin"
  | "unpin"
  | "lock"
  | "unlock"
  // The curator marked a skill unused; no file changed, the skill's name is in `note`.
  | "stale"
export type Actor = "user" | "review" | "agent" | "system"

export type Entry = {
  readonly id: string
  readonly ts: number
  readonly actor: Actor
  readonly action: Action
  /** File path relative to the learned root, e.g. `skills/release/SKILL.md`. Empty for entries that touch no file. */
  readonly target: string
  /** sha256 of the file before this entry, or null when it did not exist. */
  readonly before: string | null
  /** sha256 of the file after this entry, or null when it was deleted. */
  readonly after: string | null
  readonly candidate?: string
  readonly rollbackOf?: string
  readonly note?: string
  readonly rules?: readonly string[]
  /** Entries written as one operation (moving a skill's files); they are rolled back together. */
  readonly group?: string
  /** The entry is half of a move of a skill into or out of the archive. */
  readonly move?: "archive" | "unarchive"
  /** An archived skill whose content another skill now covers. */
  readonly absorbedInto?: string
  /** The change was applied without the user's approval (`apply: "auto"`). */
  readonly auto?: boolean
}

/** A refusal with a stable code, so callers can tell a locked skill from a stale candidate. */
export class Refusal extends Error {
  constructor(
    readonly code: "locked" | "pinned" | "stale" | "exists" | "missing" | "unknown-entry" | "unknown-snapshot" | "rejected",
    message: string,
  ) {
    super(message)
  }
}

const FILE_ACTIONS: ReadonlySet<Action> = new Set(["create", "patch", "delete", "rollback", "restore"])
const SNAPSHOTS_KEPT = 3
const LOCK_STALE_MS = 30_000
export const LOCK_BEAT_MS = 5_000
const LOCK_WAIT_MS = 5_000

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex")

const id = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
export const newID = id

// --- locking -------------------------------------------------------------------------------------------------------

const queues = new Map<string, Promise<unknown>>()

/**
 * Runs `work` while holding the learned tree's lock: serialized inside this process, and guarded across processes by
 * an exclusively created lock file. The holder refreshes the file's mtime while it works, so a lock that has not been
 * touched for 30 seconds belongs to a dead process and may be reclaimed. Across processes this is best effort: it keeps
 * ordinary concurrent use (a desktop service and a CLI) from interleaving, not an adversary.
 */
export async function withLock<T>(home: Home.Info, work: () => Promise<T>, wait = LOCK_WAIT_MS): Promise<T> {
  const previous = queues.get(home.root) ?? Promise.resolve()
  const run = previous.catch(() => undefined).then(() => withFileLock(home, work, wait))
  queues.set(home.root, run)
  return run.finally(() => {
    if (queues.get(home.root) === run) queues.delete(home.root)
  })
}

const readLockToken = (file: string) => readFile(file, "utf8").catch(() => undefined)

async function acquire(file: string, deadline: number): Promise<string> {
  while (true) {
    const token = `${process.pid} ${Date.now()} ${randomBytes(6).toString("hex")}`
    const handle = await open(file, "wx", Home.FILE_MODE).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST") return undefined
      throw error
    })
    if (handle) {
      await handle.writeFile(token)
      await handle.close()
      return token
    }
    const seen = await readLockToken(file)
    const age = await stat(file).then(
      (info) => Date.now() - info.mtimeMs,
      () => 0,
    )
    if (age > LOCK_STALE_MS && seen !== undefined) await reclaim(file, seen)
    else if (Date.now() > deadline) throw new Error("the learned tree is locked by another process")
    else await sleep(25)
  }
}

/**
 * Takes a stale lock out of the way with one atomic rename, so only one reclaimer wins. If the file turns out to hold a
 * different token than the stale one we judged (a live process replaced it in between), it is put back instead of lost.
 */
async function reclaim(file: string, stale: string) {
  const moved = `${file}.stale-${process.pid}-${randomBytes(4).toString("hex")}`
  const renamed = await rename(file, moved).then(
    () => true,
    () => false,
  )
  if (!renamed) return
  if ((await readLockToken(moved)) === stale) return void (await rm(moved, { force: true }))
  await link(moved, file).catch(() => undefined)
  await rm(moved, { force: true })
}

async function withFileLock<T>(home: Home.Info, work: () => Promise<T>, wait: number): Promise<T> {
  const file = path.join(home.root, ".lock")
  await Home.ensureDir(home.root)
  const token = await acquire(file, Date.now() + wait)
  const beat = setInterval(() => void utimes(file, new Date(), new Date()).catch(() => undefined), LOCK_BEAT_MS)
  beat.unref()
  return work().finally(async () => {
    clearInterval(beat)
    // Only remove a lock that is still ours: after a long pause another process may have reclaimed it.
    if ((await readLockToken(file)) === token) await rm(file, { force: true })
  })
}

// --- blobs and the log ---------------------------------------------------------------------------------------------

export async function putBlob(home: Home.Info, text: string): Promise<string> {
  const hash = sha256(text)
  const file = path.join(Home.blobs(home), hash)
  if ((await Home.readText(file)) === undefined) await Home.writeAtomic(file, text)
  return hash
}

export const getBlob = (home: Home.Info, hash: string) => Home.readText(path.join(Home.blobs(home), hash))

export async function read(home: Home.Info): Promise<Entry[]> {
  const text = (await Home.readText(Home.ledger(home))) ?? ""
  return text.split("\n").flatMap((line) => {
    if (!line.trim()) return []
    // A crash can leave one torn final line; the entries before it are still good.
    try {
      return [JSON.parse(line) as Entry]
    } catch {
      return []
    }
  })
}

/** Appends one entry. This is the only writer of the log, and callers hold the tree lock. */
export async function append(home: Home.Info, fields: Omit<Entry, "id" | "ts">): Promise<Entry> {
  const entry: Entry = { id: id("l"), ts: Date.now(), ...fields }
  await Home.append(Home.ledger(home), `${JSON.stringify(entry)}\n`)
  return entry
}

// --- changes -------------------------------------------------------------------------------------------------------

export type Change = {
  readonly target: string
  /**
   * The new file text, or null to delete the file. A function is called under the lock with the file's current text, so a
   * change built from the file (add one fact to a list) cannot be based on a stale copy; it may throw a `Refusal`.
   */
  readonly content: string | null | ((current: string | null) => string | null | Promise<string | null>)
  readonly actor: Actor
  readonly action: Action
  readonly candidate?: string
  readonly rollbackOf?: string
  readonly note?: string
  readonly group?: string
  readonly move?: Entry["move"]
  readonly absorbedInto?: string
  readonly auto?: boolean
  /** Called under the lock with the file's current text; a returned Refusal blocks the change. */
  readonly guard?: (current: string | null) => Refusal | undefined | Promise<Refusal | undefined>
}

const fileHash = async (home: Home.Info, target: string) => {
  const text = await Home.readText(Home.absolute(home, target))
  return { text, hash: text === undefined ? null : sha256(text) }
}

async function materialize(home: Home.Info, target: string, content: string | null) {
  const file = Home.absolute(home, target)
  if (content === null) return Home.removeFile(file)
  return Home.writeAtomic(file, content)
}

/**
 * Records a change in the ledger without touching the file: both blobs, then the entry. A crash after this call
 * leaves a record that `recover` rolls forward. Callers hold the tree lock.
 */
export async function record(home: Home.Info, change: Change): Promise<Entry> {
  return (await recordWith(home, change)).entry
}

async function recordWith(home: Home.Info, change: Change): Promise<{ entry: Entry; content: string | null }> {
  const current = await fileHash(home, change.target)
  const refusal = await change.guard?.(current.text ?? null)
  if (refusal) throw refusal
  const content = typeof change.content === "function" ? await change.content(current.text ?? null) : change.content
  if (current.text !== undefined) await putBlob(home, current.text)
  const after = content === null ? null : await putBlob(home, content)
  const entry = await append(home, {
    actor: change.actor,
    action: change.action,
    target: change.target,
    before: current.hash,
    after,
    candidate: change.candidate,
    rollbackOf: change.rollbackOf,
    note: change.note,
    group: change.group,
    move: change.move,
    absorbedInto: change.absorbedInto,
    auto: change.auto,
  })
  return { entry, content }
}

/**
 * The one way a learned file changes: ledger entry first, then the file. If the ledger write fails nothing is
 * written, so there is never a change without a record of it.
 */
export function write(home: Home.Info, change: Change): Promise<Entry> {
  return withLock(home, () => writeLocked(home, change))
}

async function writeLocked(home: Home.Info, change: Change) {
  const { entry, content } = await recordWith(home, change)
  await materialize(home, change.target, content)
  // The file is in place: from here on a mismatch is someone's edit, not a write that crashed half way.
  await append(home, { actor: "system", action: "applied", target: "", before: null, after: null, note: entry.id })
  return entry
}

/**
 * Several file changes as one operation, under one lock, sharing a `group`. `build` runs under the lock and does every
 * check before the first write, so a refusal writes nothing. A crash part way leaves the earlier changes recorded, which
 * is why a move writes the copies before it removes the originals.
 */
export function writeGroup(home: Home.Info, build: () => Promise<readonly Change[]>): Promise<Entry[]> {
  return withLock(home, async () => {
    const group = id("g")
    const done: Entry[] = []
    for (const change of await build()) done.push(await writeLocked(home, { ...change, group }))
    return done
  })
}

/** Appends a scan-reject entry. Only rule names are kept; the rejected text itself is not stored. Callers hold the lock. */
export function appendRejection(home: Home.Info, input: { candidate?: string; rules: readonly string[]; note?: string }) {
  return append(home, {
    actor: "system",
    action: "scan-reject",
    target: "",
    before: null,
    after: null,
    candidate: input.candidate,
    rules: input.rules,
    note: input.note,
  })
}

export const logRejection = (home: Home.Info, input: Parameters<typeof appendRejection>[1]) =>
  withLock(home, () => appendRejection(home, input))

// --- recovery and rollback -----------------------------------------------------------------------------------------

export type Recovery = {
  /** Targets whose file was missing the change the ledger recorded; the change was applied. */
  readonly repaired: readonly Entry[]
  /** Targets whose file matches neither side of the latest entry, e.g. a hand edit. Reported, never touched. */
  readonly drift: readonly { readonly target: string; readonly expected: string | null; readonly actual: string | null }[]
}

/**
 * Compares each file with the latest ledger entry for it. A file still at the entry's `before` state is a write
 * that crashed after the ledger entry: the blob is on disk, so the write is finished. Anything else is drift.
 */
export async function recover(home: Home.Info): Promise<Recovery> {
  // Nothing was ever written, so there is nothing to repair and no reason to create the learned directory.
  if ((await Home.readText(Home.ledger(home))) === undefined) return { repaired: [], drift: [] }
  return withLock(home, async () => {
    const latest = new Map<string, Entry>()
    const entries = await read(home)
    const finished = new Set(entries.flatMap((entry) => (entry.action === "applied" && entry.note ? [entry.note] : [])))
    for (const entry of entries) if (FILE_ACTIONS.has(entry.action) && entry.target) latest.set(entry.target, entry)
    const repaired: Entry[] = []
    const drift: { target: string; expected: string | null; actual: string | null }[] = []
    for (const entry of latest.values()) {
      const current = await fileHash(home, entry.target)
      if (current.hash === entry.after) continue
      // An entry with a completion marker was applied; a file that differs now was changed or removed by hand and is
      // reported, never restored over the user's edit.
      if (!finished.has(entry.id) && current.hash === entry.before && entry.before !== entry.after) {
        const content = entry.after === null ? null : await getBlob(home, entry.after)
        if (content === undefined) {
          drift.push({ target: entry.target, expected: entry.after, actual: current.hash })
          continue
        }
        await materialize(home, entry.target, content)
        repaired.push(entry)
        continue
      }
      drift.push({ target: entry.target, expected: entry.after, actual: current.hash })
    }
    return { repaired, drift }
    // Wait out a dead holder's lock: a service that crashed mid-write and restarted at once must still recover.
  }, LOCK_STALE_MS + 2_000)
}

/**
 * Restores the file to how it was before `entryID`. Later edits to the same file are discarded with it, and the
 * rollback is itself an entry, so it can be rolled back in turn. An entry of a group (a moved skill) takes the whole
 * group back.
 */
export async function rollback(
  home: Home.Info,
  entryID: string,
  options: {
    actor?: Actor
    guard?: (target: string) => Change["guard"]
    /** More files to take back with the entry, built under the same lock and written in the same group. */
    also?: () => Promise<readonly Change[]>
  } = {},
): Promise<Entry> {
  const entries = await read(home)
  const entry = entries.find((item) => item.id === entryID)
  if (!entry || !FILE_ACTIONS.has(entry.action) || !entry.target)
    throw new Refusal("unknown-entry", `No file-changing ledger entry ${entryID}.`)
  const members = entry.group ? entries.filter((item) => item.group === entry.group && item.target) : [entry]
  const done = await writeGroup(home, async () => {
    const changes: Change[] = []
    for (const member of members.toReversed()) {
      const content = member.before === null ? null : await getBlob(home, member.before)
      if (content === undefined) throw new Refusal("missing", `The blob for the state before ${member.id} is gone.`)
      const guard = options.guard?.(member.target)
      const refusal = await guard?.((await fileHash(home, member.target)).text ?? null)
      if (refusal) throw refusal
      changes.push({
        target: member.target,
        content,
        actor: options.actor ?? "user",
        action: "rollback",
        rollbackOf: member.id,
        candidate: member.candidate,
        move: member.move,
      })
    }
    for (const extra of (await options.also?.()) ?? [])
      changes.push({ ...extra, actor: options.actor ?? "user", action: "rollback" })
    return changes
  })
  return done.find((item) => item.rollbackOf === entry.id)!
}

// --- snapshots -----------------------------------------------------------------------------------------------------

export type Snapshot = {
  readonly id: string
  readonly ts: number
  readonly label: string
  readonly files: Readonly<Record<string, string>>
  /** The top folders the snapshot covers; a snapshot without it saw only `skills/`. */
  readonly roots?: readonly string[]
}

const SKILL_ROOTS = ["skills", "projects", "archive"]

const skillFiles = async (home: Home.Info, roots: readonly string[]) =>
  (await Promise.all(roots.map((root) => listFiles(path.join(home.root, root))))).flat()

export async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
  const nested = await Promise.all(
    entries.map((entry) =>
      entry.isDirectory() ? listFiles(path.join(directory, entry.name)) : Promise.resolve([path.join(directory, entry.name)]),
    ),
  )
  return nested.flat().filter((file) => !path.basename(file).includes(".tmp-"))
}

/** Saves every learned skill file, content-addressed, and keeps the newest three snapshots. */
export function snapshot(home: Home.Info, label: string): Promise<Snapshot> {
  return withLock(home, async () => {
    const files = Object.fromEntries(
      await Promise.all(
        (await skillFiles(home, SKILL_ROOTS)).map(async (file) => [
          Home.relative(home, file),
          await putBlob(home, (await Home.readText(file)) ?? ""),
        ]),
      ),
    )
    const saved: Snapshot = { id: id("s"), ts: Date.now(), label, files, roots: SKILL_ROOTS }
    await Home.writeAtomic(path.join(Home.snapshots(home), `${saved.id}.json`), JSON.stringify(saved))
    await append(home, { actor: "system", action: "snapshot", target: "", before: null, after: null, note: `${saved.id} ${label}` })
    const all = (await readdir(Home.snapshots(home))).filter((name) => name.endsWith(".json")).sort()
    await Promise.all(all.slice(0, Math.max(0, all.length - SNAPSHOTS_KEPT)).map((name) => rm(path.join(Home.snapshots(home), name))))
    return saved
  })
}

export async function snapshots(home: Home.Info): Promise<Snapshot[]> {
  const names = (await readdir(Home.snapshots(home)).catch(() => [])).filter((name) => name.endsWith(".json")).sort()
  const all = await Promise.all(names.map((name) => Home.readJsonLoose<Snapshot | undefined>(path.join(Home.snapshots(home), name), undefined)))
  return all.filter((item): item is Snapshot => item !== undefined)
}

/** Puts the skill tree back as the snapshot saw it, after taking a snapshot of the current tree so this is undoable. */
export async function restore(home: Home.Info, snapshotID: string, options: { guard?: Change["guard"] } = {}) {
  const wanted = (await snapshots(home)).find((item) => item.id === snapshotID)
  if (!wanted) throw new Refusal("unknown-snapshot", `No snapshot ${snapshotID}.`)
  await snapshot(home, `before restoring ${snapshotID}`)
  return writeGroup(home, async () => {
    const current = (await skillFiles(home, wanted.roots ?? ["skills"])).map((file) => Home.relative(home, file))
    const changes: Change[] = []
    for (const target of new Set([...current, ...Object.keys(wanted.files)])) {
      const hash = wanted.files[target]
      const content = hash === undefined ? null : await getBlob(home, hash)
      if (content === undefined) throw new Refusal("missing", `A blob of snapshot ${snapshotID} is gone.`)
      const existing = await fileHash(home, target)
      if (existing.text === content || (existing.text === undefined && content === null)) continue
      changes.push({ target, content, actor: "user", action: "restore", note: snapshotID, guard: options.guard })
    }
    return changes
  })
}
