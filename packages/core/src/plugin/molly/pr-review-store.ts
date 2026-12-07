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
})
export type State = typeof State.Type

export const empty: State = { version: 1, entries: {} }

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
  const kept =
    ids.length <= MAX_ENTRIES
      ? state
      : { ...state, entries: Object.fromEntries(Object.entries(state.entries).sort((a, b) => (b[1].review.finishedAt ?? b[1].review.startedAt) - (a[1].review.finishedAt ?? a[1].review.startedAt)).slice(0, MAX_ENTRIES)) }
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
