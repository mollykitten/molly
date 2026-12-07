export * as SessionRevert from "./revert.js"

import path from "path"
import { and, asc, eq, gt, inArray, or, sql } from "drizzle-orm"
import { Clock, DateTime, Effect } from "effect"
import { Database } from "../database/database.js"
import { Bus } from "../bus.js"
import { Instance } from "../instance/service.js"
import { ProjectTable } from "../project/sql.js"
import { RelativePath } from "../schema.js"
import { Snapshot } from "../snapshot.js"
import { SessionEvent } from "./event.js"
import { BusyError, MessageNotFoundError } from "./error.js"
import { SessionMessage } from "./message.js"
import { SessionSchema } from "./schema.js"
import { SessionHistory } from "./history.js"
import { SessionMessageTable, SessionTable } from "./sql.js"

interface BoundaryInput {
  readonly session: SessionSchema.Info
  readonly messageID: SessionMessage.ID
  /** Whether a session is running right now; a sub-session that is can still write files. */
  readonly isActive: (sessionID: SessionSchema.ID) => Effect.Effect<boolean>
  /** Whether a background job of a session (shell, codemode script, generation) is still running, after its step is over. */
  readonly hasBackground?: (sessionID: SessionSchema.ID) => Effect.Effect<boolean>
}

export const stage = Effect.fn("SessionRevert.stage")(function* (input: BoundaryInput & { files?: boolean }) {
  const instances = yield* Instance.Service
  const database = yield* Database.Service
  const bus = yield* Bus.Service

  return yield* Effect.gen(function* () {
    const snapshot = yield* Snapshot.Service
    const found = yield* analyze(database.db, snapshot, input)
    // A sub-session that is still writing into this folder would have its file overwritten, so the rewind waits.
    if (found.blocked && input.files !== false) return yield* new BusyError({ sessionID: found.blocked.sessionID })
    const original = input.session.revert?.snapshot ?? found.current
    const restore = new Map<RelativePath, Snapshot.ID>()
    // Putting an earlier rewind back first: a file the person changed since, or edited between two steps, is not ours to overwrite.
    if (original)
      for (const file of found.previous) if (!found.changed.has(file) && !found.edited.includes(file)) restore.set(file, original)
    const next = input.files === false ? new Map<RelativePath, Snapshot.ID>() : found.files
    for (const [file, tree] of next) restore.set(file, tree)
    if (restore.size) yield* snapshot.restore({ files: restore })
    const after = original ? ((yield* snapshot.capture()) ?? original) : undefined
    // A file an earlier rewind put back and this one leaves as the person edited it still differs from `original`, and
    // Undo owes it back, so it stays in the list; one the person changed after that rewind is theirs and is not listed.
    const left = found.previous.filter((file) => found.edited.includes(file) && !found.changed.has(file))
    const files =
      original && after
        ? yield* snapshot.diff({ from: original, to: after, paths: Array.from(new Set([...next.keys(), ...left])) })
        : []
    const edited = input.files === false ? [] : found.edited
    const revert = {
      messageID: input.messageID,
      snapshot: original,
      files,
      ...(found.kept.length ? { kept: found.kept } : {}),
      ...(edited.length ? { edited } : {}),
      ...(after ? { after } : {}),
    } satisfies SessionSchema.Info["revert"]
    yield* bus.publish(SessionEvent.RevertEvent.Staged, {
      sessionID: input.session.id,
      revert,
    })
    return revert
  }).pipe(instances.provide(input.session))
})

/** What a rewind to `messageID` would put back and what it would leave as it is, with nothing changed in the working copy. */
export const preview = Effect.fn("SessionRevert.preview")(function* (input: BoundaryInput) {
  const instances = yield* Instance.Service
  const database = yield* Database.Service

  return yield* Effect.gen(function* () {
    const snapshot = yield* Snapshot.Service
    const found = yield* analyze(database.db, snapshot, input)
    if (found.blocked) return { files: [], kept: [], edited: [], blocked: found.blocked }
    return {
      files: Array.from(found.files.keys()).sort(),
      kept: [...found.kept].sort(),
      edited: [...found.edited].sort(),
    }
  }).pipe(instances.provide(input.session))
})

export const clear = Effect.fn("SessionRevert.clear")(function* (session: SessionSchema.Info) {
  const instances = yield* Instance.Service
  const bus = yield* Bus.Service
  yield* Effect.gen(function* () {
    const snapshot = yield* Snapshot.Service
    if (!session.revert) return
    const original = session.revert.snapshot
    const kept: RelativePath[] = []
    if (original) {
      // A file that differs from the tree right after the rewind was changed since: Undo leaves it as it is.
      const now = session.revert.after ? yield* snapshot.capture() : undefined
      const changed = new Set<RelativePath>(
        session.revert.after && now ? yield* snapshot.files({ from: session.revert.after, to: now }) : [],
      )
      const restore = new Map<RelativePath, Snapshot.ID>()
      for (const file of session.revert.files ?? []) {
        const name = RelativePath.make(file.file)
        if (changed.has(name)) kept.push(name)
        else restore.set(name, original)
      }
      yield* snapshot.restore({ files: restore })
    }
    yield* bus.publish(SessionEvent.RevertEvent.Cleared, {
      sessionID: session.id,
      ...(kept.length ? { kept: kept.sort() } : {}),
    })
  }).pipe(instances.provide(session))
})

export const commit = Effect.fn("SessionRevert.commit")(function* (bus: Bus.Interface, session: SessionSchema.Info) {
  if (!session.revert) return
  yield* bus.publish(SessionEvent.RevertEvent.Committed, {
    sessionID: session.id,
    to: session.revert.messageID,
  })
})

/**
 * Everything a rewind decides before it touches a file: which files go back to their start, which stay because a
 * sub-session changed them (`kept`) or the person did (`edited`), and whether a sub-session is still writing (`blocked`).
 */
const analyze = Effect.fn("SessionRevert.analyze")(function* (
  db: Database.Interface["db"],
  snapshot: Snapshot.Interface,
  input: BoundaryInput,
) {
  const found = yield* plan(db, input)
  const prior = input.session.revert
  const previous = (prior?.files ?? []).map((file) => RelativePath.make(file.file))
  const current = yield* snapshot.capture()
  // What differs from the tree right after an earlier rewind was changed since, and a rewind does not undo that.
  const changed = new Set<RelativePath>()
  if (prior?.after && current) for (const file of yield* snapshot.files({ from: prior.after, to: current })) changed.add(file)

  const none = { files: new Map<RelativePath, Snapshot.ID>(), kept: found.kept, edited: [] as RelativePath[] }
  if (found.blocked) return { ...none, blocked: found.blocked, previous, current, changed }

  // A file the person changed after the agent's step began touching it was edited by hand and stays, wherever the edit
  // fell: after the last step, or in the gap between two steps (the next step then starts from the edited file, so
  // putting back the first step's start would lose it). A file an earlier rewind put back is compared with that rewind.
  const edited: RelativePath[] = []
  // A gap between two steps that cannot be compared, because the earlier step has no recorded end (a crash), is unknown, and an
  // unknown gap keeps the file: leaving a file as it is costs the person one more click, putting back over a hand edit loses
  // it. The gap after the last step is not treated so: a turn that is still running has no end yet, and a rewind stops it first.
  const unknown = Symbol("unknown")
  const gaps = new Map<number, Set<RelativePath> | typeof unknown>()
  const gap = Effect.fnUntraced(function* (index: number) {
    const cached = gaps.get(index)
    if (cached) return cached
    const last = index + 1 >= found.steps.length
    const from = found.steps[index]?.end
    const to = last ? current : found.steps[index + 1]?.start
    // Equal trees are the usual case, a step starting where the last one ended, and need no comparison.
    const changed: Set<RelativePath> | typeof unknown =
      !last && !from ? unknown : from && to && from !== to ? new Set(yield* snapshot.files({ from, to })) : new Set<RelativePath>()
    gaps.set(index, changed)
    return changed
  })
  for (const [file, step] of found.files) {
    // A file an earlier rewind put back has its last gap spoiled by that rewind (the working copy holds the restore), so it is
    // compared with the rewind instead; the gaps between steps are the steps' own and still tell an edit made between them.
    const restored = previous.includes(file)
    if (restored && prior?.after && changed.has(file)) {
      edited.push(file)
      continue
    }
    for (let index = step.first; index < found.steps.length - (restored ? 1 : 0); index++) {
      const between = yield* gap(index)
      if (between !== unknown && !between.has(file)) continue
      edited.push(file)
      break
    }
  }

  const files = new Map<RelativePath, Snapshot.ID>()
  for (const [file, step] of found.files) if (!edited.includes(file)) files.set(file, step.start)
  return { files, kept: found.kept, edited, blocked: undefined, previous, current, changed }
})

/** How long a sub-session step with no end time still counts as running when its session is not. */
const OPEN_STEP_MS = 15 * 60 * 1000

interface Step {
  readonly start: Snapshot.ID
  /** The position in `steps` of the first step that touched the file, where the person's edits start to count. */
  readonly first: number
}

/** An agent step after the rewound message: the tree when it began and, if it got that far, when it ended. */
interface Span {
  readonly start: Snapshot.ID
  readonly end?: Snapshot.ID
}

export interface Working {
  readonly sessionID: SessionSchema.ID
  readonly title?: string
  /** Set when the session itself is idle and only a job it started in the background still runs, which the person can stop. */
  readonly background?: true
}

const plan = Effect.fn("SessionRevert.plan")(function* (db: Database.Interface["db"], input: BoundaryInput) {
  const boundary = yield* db
    .select()
    .from(SessionMessageTable)
    .where(and(eq(SessionMessageTable.session_id, input.session.id), eq(SessionMessageTable.id, input.messageID)))
    .get()
    .pipe(Effect.orDie)
  if (!boundary)
    return yield* new MessageNotFoundError({ sessionID: input.session.id, messageID: input.messageID })
  const since = DateTime.toEpochMillis(SessionHistory.decodeMessageRowSync(boundary).time.created)
  const rows = yield* db
    .select()
    .from(SessionMessageTable)
    .where(
      and(
        eq(SessionMessageTable.session_id, input.session.id),
        eq(SessionMessageTable.type, "assistant"),
        gt(SessionMessageTable.seq, boundary.seq),
      ),
    )
    .orderBy(asc(SessionMessageTable.seq))
    .all()
    .pipe(Effect.orDie)
  const files = new Map<RelativePath, Step>()
  const steps: Span[] = []
  for (const row of rows) {
    const message = SessionHistory.decodeMessageRowSync(row)
    if (message.type !== "assistant" || !message.snapshot?.start) continue
    const first = steps.push({ start: message.snapshot.start, end: message.snapshot.end }) - 1
    for (const file of message.snapshot.files ?? [])
      files.set(file, files.get(file) ?? { start: message.snapshot.start, first })
  }
  // A step's files are the tree's change from its start to its end, so a sub-session that works in this same folder
  // while the step runs leaves its edits in the list. Putting those back would undo the child's work, which a rewind
  // never touches: they stay as they are and are reported as kept. A child in its own worktree writes elsewhere.
  const kept: RelativePath[] = []
  if (!files.size) return { files, steps, kept, blocked: undefined as Working | undefined }
  const theirs = yield* childFiles(db, input, since)
  if (theirs.working) return { files, steps, kept, blocked: theirs.working }
  for (const file of Array.from(files.keys())) {
    if (!theirs.touched.has(file)) continue
    files.delete(file)
    kept.push(file)
  }
  return { files, steps, kept, blocked: undefined as Working | undefined }
})

const fold = (value: string) => {
  const resolved = path.resolve(value)
  return process.platform === "darwin" || process.platform === "win32" ? resolved.toLowerCase() : resolved
}

const within = (root: string, target: string) =>
  target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep)

/**
 * The files that the sub-sessions of a session, at any depth, changed while they worked in the same tree as the
 * session, from `since` (the rewound message's time) on, and the first of them that is still writing.
 *
 * "The same tree" is nesting, not equality: a child in a subfolder of the session's folder (or the other way round)
 * reaches the same files. A folder inside one of the project's sandboxes (a git worktree) is its own tree.
 */
const childFiles = Effect.fn("SessionRevert.childFiles")(function* (
  db: Database.Interface["db"],
  input: BoundaryInput,
  since: number,
) {
  const project = yield* db
    .select({ sandboxes: ProjectTable.sandboxes })
    .from(ProjectTable)
    .where(eq(ProjectTable.id, input.session.projectID))
    .get()
    .pipe(Effect.orDie)
  const sandboxes = (project?.sandboxes ?? []).map(fold)
  const tree = (directory: string) => sandboxes.find((sandbox) => within(sandbox, directory))
  const home = fold(input.session.location.directory)
  const sameTree = (directory: string) => {
    const other = fold(directory)
    return (within(home, other) || within(other, home)) && tree(other) === tree(home)
  }

  const inFolder: { readonly id: SessionSchema.ID; readonly title: string | null }[] = []
  const seen = new Set<string>([input.session.id])
  let level: SessionSchema.ID[] = [input.session.id]
  while (level.length) {
    const children = yield* db
      .select({ id: SessionTable.id, directory: SessionTable.directory, title: SessionTable.title })
      .from(SessionTable)
      .where(inArray(SessionTable.parent_id, level))
      .all()
      .pipe(Effect.orDie)
    level = []
    for (const child of children) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      level.push(child.id)
      if (sameTree(child.directory)) inFolder.push({ id: child.id, title: child.title })
    }
  }
  const touched = new Set<RelativePath>()
  if (!inFolder.length) return { touched, working: undefined as Working | undefined }

  // Only the file list of the steps that were not over before `since` is read, not the steps themselves.
  const completed = sql<number | null>`json_extract(${SessionMessageTable.data}, '$.time.completed')`
  const listed = sql<string | null>`json_extract(${SessionMessageTable.data}, '$.snapshot.files')`
  const rows = yield* db
    .select({
      session: SessionMessageTable.session_id,
      seq: SessionMessageTable.seq,
      created: SessionMessageTable.time_created,
      completed,
      listed,
    })
    .from(SessionMessageTable)
    .where(
      and(
        inArray(
          SessionMessageTable.session_id,
          inFolder.map((child) => child.id),
        ),
        eq(SessionMessageTable.type, "assistant"),
        or(sql`${completed} IS NULL`, sql`${completed} >= ${since}`),
      ),
    )
    .orderBy(asc(SessionMessageTable.seq))
    .all()
    .pipe(Effect.orDie)
  const last = new Map<string, (typeof rows)[number]>()
  for (const row of rows) {
    last.set(row.session, row)
    if (row.listed) for (const file of JSON.parse(row.listed) as string[]) touched.add(RelativePath.make(file))
  }

  // A child is still writing while its execution runs, or while a job it started in the background does. Its last step with no end time covers a runner that has not said
  // so yet, but a step a crash left open never ends, so it counts only while it is recent. A step that ended without a
  // file list (the snapshot failed) is unknown and does not block: waiting would never end.
  const now = yield* Clock.currentTimeMillis
  for (const child of inFolder) {
    const step = last.get(child.id)
    const open = step !== undefined && step.completed === null && now - step.created < OPEN_STEP_MS
    const running = open || (yield* input.isActive(child.id))
    const background = !running && input.hasBackground ? yield* input.hasBackground(child.id) : false
    if (running || background)
      return {
        touched,
        working: { sessionID: child.id, ...(child.title ? { title: child.title } : {}), ...(background ? { background: true as const } : {}) } as
          | Working
          | undefined,
      }
  }
  return { touched, working: undefined as Working | undefined }
})
