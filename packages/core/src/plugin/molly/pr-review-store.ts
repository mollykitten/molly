export * as PrReviewStore from "./pr-review-store.js"

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { MollyReview } from "@opencode/schema/molly-review"
import { Option, Schema } from "effect"

/**
 * What the review found for each session, in its own file under `$MOLLY_HOME/review/` that only the git plugin writes. It is
 * a file of its own, not part of the pull requests' file, so a damaged review cannot move the person's ties aside. A file that
 * is damaged is kept beside and read as empty; a file that cannot be read now fails the call and nothing is replaced.
 */

export const MAX_ENTRIES = 300
/** The most dismissed or posted ids kept for one pull request. */
export const MAX_IDS = 200

export const State = Schema.Struct({
  version: Schema.Literal(1),
  entries: Schema.Record(Schema.String, MollyReview.Entry),
  /**
   * The daily runs of a session whose pull request was unlinked, so unlinking and linking again does not reset the daily limit.
   * The session's next review takes them back into its entry; a deleted session takes them with it.
   */
  held: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.Finite))),
})
export type State = typeof State.Type

export const empty: State = { version: 1, entries: {} }

/** The session's daily runs, from its entry or from what an unlink held. */
export const runsOf = (state: State, sessionID: string): readonly number[] | undefined => state.entries[sessionID]?.runs ?? state.held?.[sessionID]

/** The state without what was held for the session. */
export function release(state: State, sessionID: string): State {
  if (!state.held || !Object.hasOwn(state.held, sessionID)) return state
  const { [sessionID]: _taken, ...held } = state.held
  const { held: _all, ...rest } = state

  return Object.keys(held).length > 0 ? { ...rest, held } : rest
}

/**
 * Drops the session's review. An unlink (`keepRuns`) holds the session's recent runs, so the daily limit is not reset by
 * linking the pull request again; a deleted session leaves nothing behind.
 */
export function drop(state: State, sessionID: string, now: number, keepRuns: boolean): State {
  const runs = keepRuns ? MollyReview.recentRuns(runsOf(state, sessionID), now) : []
  const { [sessionID]: _gone, ...entries } = state.entries
  const released = release({ ...state, entries }, sessionID)

  return runs.length > 0 ? { ...released, held: { ...released.held, [sessionID]: runs } } : released
}

const decode = Schema.decodeUnknownOption(State)

export async function load(file: string): Promise<State> {
  let raw: string
  try {
    raw = await readFile(file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return empty
    throw error
  }
  try {
    const decoded = decode(JSON.parse(raw))
    if (Option.isSome(decoded)) return decoded.value
  } catch {}
  await rename(file, `${file}.damaged-${Date.now()}`).catch(() => undefined)
  return empty
}

export async function save(file: string, state: State): Promise<void> {
  const ids = Object.keys(state.entries)
  const trimmed =
    ids.length <= MAX_ENTRIES
      ? state
      : { ...state, entries: Object.fromEntries(Object.entries(state.entries).sort((a, b) => (b[1].review.finishedAt ?? b[1].review.startedAt) - (a[1].review.finishedAt ?? a[1].review.startedAt)).slice(0, MAX_ENTRIES)) }
  const held = Object.entries(trimmed.held ?? {})
  const kept =
    held.length <= MAX_ENTRIES
      ? trimmed
      : { ...trimmed, held: Object.fromEntries(held.sort((a, b) => Math.max(0, ...b[1]) - Math.max(0, ...a[1])).slice(0, MAX_ENTRIES)) }
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(kept, null, 2)}\n`, { mode: 0o600 })
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

/** A transient reason is worth another try later (no network, no model yet, a cap that rolls over); the rest is final for that commit. */
export const transient = (reason: MollyReview.Reason | undefined): boolean => reason === "no-diff" || reason === "no-model" || reason === "cap" || reason === "error"

/** How long a skipped review for a transient reason waits before the next look tries it again. */
export const RETRY_MS = 10 * 60 * 1000

/** A commit whose call ended in an error this many times is not tried again by itself: a call may be billed even when it fails. */
export const MAX_ATTEMPTS = 3

/** A review that began this long ago and never ended was lost (the server stopped): the next look starts it again. */
export const STALE_MS = 15 * 60 * 1000

/**
 * Whether the pull request at `headSha` still needs a review, given what the file holds: no review of this commit yet, one that
 * was lost, or one that was skipped for a reason that may have passed.
 */
export function wanted(entry: MollyReview.Entry | undefined, url: string, headSha: string, now: number): boolean {
  if (!entry || entry.review.url !== url || entry.review.headSha !== headSha) return true
  const review = entry.review
  if (review.status === "running") return now - review.startedAt > STALE_MS
  if (review.status === "skipped") {
    if (review.reason === "error" && (review.attempts ?? 0) >= MAX_ATTEMPTS) return false

    // The daily limit rolls over: the claim looks at it again, and a session still at it gets the same answer without a call.
    const passes = transient(review.reason) || (review.reason === "limit" && review.limit === "daily")
    return passes && now - (review.finishedAt ?? review.startedAt) > RETRY_MS
  }

  return false
}
