import type { BoardReview } from "./board-map"

// Two facts about a session that the board needs and that no session field carries: whether the judge parked it, and
// whether the work has a merge request. Both are read from what the session already holds.

type MessageLike = { type: string; metadata?: Record<string, unknown> | undefined }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/**
 * The judge parked the session when its last word is a steering message with `parked: true` and nobody has spoken since:
 * the work needs the person's decision. Any message from the person ends it, since the judge starts over on their next turn.
 * Messages that were not loaded say nothing, so a session never opened reads as not parked.
 */
export function judgeNeedsUser(messages: readonly MessageLike[]): boolean {
  for (const message of messages.toReversed()) {
    if (message.type !== "user") continue

    if (message.metadata?.source !== "judge") return false

    return message.metadata.parked === true
  }

  return false
}

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined)

/**
 * The merge request of a session: `metadata.review`, `{ label, comments?, added?, removed? }`, set by whatever opens the
 * request for the work (an executor, a hook). Anything else is no review.
 */
export function readReview(metadata: Record<string, unknown> | undefined): BoardReview | undefined {
  const review = metadata?.review

  if (!isRecord(review) || typeof review.label !== "string" || !review.label.trim()) return undefined

  return {
    label: review.label.trim(),
    comments: count(review.comments),
    added: count(review.added),
    removed: count(review.removed),
  }
}
