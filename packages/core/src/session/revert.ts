export * as SessionRevert from "./revert.js"

import { and, asc, eq, gt, inArray } from "drizzle-orm"
import { DateTime, Effect } from "effect"
import { Database } from "../database/database.js"
import { Bus } from "../bus.js"
import { Instance } from "../instance/service.js"
import { RelativePath } from "../schema.js"
import { Snapshot } from "../snapshot.js"
import { SessionEvent } from "./event.js"
import { MessageNotFoundError } from "./error.js"
import { SessionMessage } from "./message.js"
import { SessionSchema } from "./schema.js"
import { SessionHistory } from "./history.js"
import { SessionMessageTable, SessionTable } from "./sql.js"

interface BoundaryInput {
  readonly sessionID: SessionSchema.ID
  readonly messageID: SessionMessage.ID
  /** The session's own folder: only a sub-session working in the same one can have written to the same files. */
  readonly directory: string
}

export const stage = Effect.fn("SessionRevert.stage")(function* (input: {
  session: SessionSchema.Info
  messageID: SessionMessage.ID
  files?: boolean
}) {
  const instances = yield* Instance.Service
  const database = yield* Database.Service
  const bus = yield* Bus.Service

  return yield* Effect.gen(function* () {
    const snapshot = yield* Snapshot.Service
    const original = input.session.revert?.snapshot ?? (yield* snapshot.capture())
    const { files: next, kept } = yield* plan(database.db, {
      sessionID: input.session.id,
      messageID: input.messageID,
      directory: input.session.location.directory,
    })
    const restore = new Map<RelativePath, Snapshot.ID>()
    if (original) {
      for (const file of input.session.revert?.files ?? []) restore.set(RelativePath.make(file.file), original)
    }
    if (input.files !== false) for (const [file, tree] of next) restore.set(file, tree)
    if (restore.size) yield* snapshot.restore({ files: restore })
    const paths = input.files === false ? [] : Array.from(next.keys())
    const files = original
      ? yield* snapshot.diff({ from: original, to: (yield* snapshot.capture()) ?? original, paths })
      : []
    const revert = {
      messageID: input.messageID,
      snapshot: original,
      files,
      ...(kept.length ? { kept } : {}),
    } satisfies SessionSchema.Info["revert"]
    yield* bus.publish(SessionEvent.RevertEvent.Staged, {
      sessionID: input.session.id,
      revert,
    })
    return revert
  }).pipe(instances.provide(input.session))
})

/** The files a rewind to `messageID` would put back and the ones it would keep, with nothing changed. */
export const preview = Effect.fn("SessionRevert.preview")(function* (input: {
  session: SessionSchema.Info
  messageID: SessionMessage.ID
}) {
  const database = yield* Database.Service
  const { files, kept } = yield* plan(database.db, {
    sessionID: input.session.id,
    messageID: input.messageID,
    directory: input.session.location.directory,
  })

  return { files: Array.from(files.keys()).sort(), kept: [...kept].sort() }
})

export const clear = Effect.fn("SessionRevert.clear")(function* (session: SessionSchema.Info) {
  const instances = yield* Instance.Service
  const bus = yield* Bus.Service
  yield* Effect.gen(function* () {
    const snapshot = yield* Snapshot.Service
    if (!session.revert) return
    const original = session.revert.snapshot
    if (original)
      yield* snapshot.restore({
        files: new Map((session.revert.files ?? []).map((file) => [RelativePath.make(file.file), original])),
      })
    yield* bus.publish(SessionEvent.RevertEvent.Cleared, {
      sessionID: session.id,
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

const plan = Effect.fn("SessionRevert.plan")(function* (db: Database.Interface["db"], input: BoundaryInput) {
  const boundary = yield* db
    .select()
    .from(SessionMessageTable)
    .where(and(eq(SessionMessageTable.session_id, input.sessionID), eq(SessionMessageTable.id, input.messageID)))
    .get()
    .pipe(Effect.orDie)
  if (!boundary) return yield* new MessageNotFoundError(input)
  const since = DateTime.toEpochMillis(SessionHistory.decodeMessageRowSync(boundary).time.created)
  const rows = yield* db
    .select()
    .from(SessionMessageTable)
    .where(
      and(
        eq(SessionMessageTable.session_id, input.sessionID),
        eq(SessionMessageTable.type, "assistant"),
        gt(SessionMessageTable.seq, boundary.seq),
      ),
    )
    .orderBy(asc(SessionMessageTable.seq))
    .all()
    .pipe(Effect.orDie)
  const files = new Map<RelativePath, Snapshot.ID>()
  for (const row of rows) {
    const message = SessionHistory.decodeMessageRowSync(row)
    if (message.type !== "assistant" || !message.snapshot?.start) continue
    for (const file of message.snapshot.files ?? [])
      if (!files.has(file)) files.set(file, message.snapshot.start)
  }
  // A step's files are the tree's change from its start to its end, so a sub-session that works in this same folder
  // while the step runs leaves its edits in the list. Putting those back would undo the child's work, which a rewind
  // never touches: they stay as they are and are reported as kept. A child in its own worktree writes elsewhere.
  const theirs = files.size ? yield* childFiles(db, input, since) : new Set<RelativePath>()
  const kept: RelativePath[] = []
  for (const file of Array.from(files.keys())) {
    if (!theirs.has(file)) continue
    files.delete(file)
    kept.push(file)
  }
  return { files, kept }
})

/**
 * The files that the sub-sessions of a session, at any depth, changed while they worked in the session's own folder,
 * from `since` (the rewound message's time) on.
 */
const childFiles = Effect.fn("SessionRevert.childFiles")(function* (
  db: Database.Interface["db"],
  input: BoundaryInput,
  since: number,
) {
  const inFolder: SessionSchema.ID[] = []
  const seen = new Set<string>([input.sessionID])
  let level: SessionSchema.ID[] = [input.sessionID]
  while (level.length) {
    const children = yield* db
      .select({ id: SessionTable.id, directory: SessionTable.directory })
      .from(SessionTable)
      .where(inArray(SessionTable.parent_id, level))
      .all()
      .pipe(Effect.orDie)
    level = []
    for (const child of children) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      level.push(child.id)
      if (child.directory === input.directory) inFolder.push(child.id)
    }
  }
  const touched = new Set<RelativePath>()
  if (!inFolder.length) return touched
  const rows = yield* db
    .select()
    .from(SessionMessageTable)
    .where(and(inArray(SessionMessageTable.session_id, inFolder), eq(SessionMessageTable.type, "assistant")))
    .all()
    .pipe(Effect.orDie)
  for (const row of rows) {
    const message = SessionHistory.decodeMessageRowSync(row)
    if (message.type !== "assistant") continue

    // A step that finished before the rewound message cannot have written into the turns after it.
    if (message.time.completed && DateTime.toEpochMillis(message.time.completed) < since) continue

    for (const file of message.snapshot?.files ?? []) touched.add(file)
  }
  return touched
})
