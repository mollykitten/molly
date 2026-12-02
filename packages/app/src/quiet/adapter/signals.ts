import type { SessionMetadata } from "@opencode/schema/session-metadata"
import { Option, Schema } from "effect"
import type { BoardReview } from "./board-map"

// Two facts about a session that the board needs and that no session field carries: whether the judge parked it, and
// whether the work has a merge request. Both are read from what the session already holds.

type MessageLike = { type: string; metadata?: SessionMetadata | undefined }

const JudgeMetadata = Schema.Struct({ source: Schema.String, parked: Schema.optionalKey(Schema.Boolean) })

const decodeJudge = Schema.decodeUnknownOption(JudgeMetadata)

/**
 * The judge parked the session when its last word is a steering message with `parked: true` and nobody has spoken since:
 * the work needs the person's decision. Any message from the person ends it, since the judge starts over on their next turn.
 * Messages that were not loaded say nothing, so a session never opened reads as not parked.
 */
export function judgeNeedsUser(messages: readonly MessageLike[]): boolean {
  for (const message of messages.toReversed()) {
    if (message.type !== "user") continue

    const judge = decodeJudge(message.metadata)

    return Option.isSome(judge) && judge.value.source === "judge" && judge.value.parked === true
  }

  return false
}

const Review = Schema.Struct({
  label: Schema.String,
  comments: Schema.optionalKey(Schema.Json),
  added: Schema.optionalKey(Schema.Json),
  removed: Schema.optionalKey(Schema.Json),
})

const decodeReview = Schema.decodeUnknownOption(Review)

const decodeNumber = Schema.decodeUnknownOption(Schema.Number)

const count = (value: Schema.Json | undefined) =>
  Option.getOrUndefined(Option.filter(decodeNumber(value), (number) => Number.isFinite(number) && number >= 0))

/**
 * The merge request of a session: `metadata.review`, `{ label, comments?, added?, removed? }`, set by whatever opens the
 * request for the work (an executor, a hook). Anything else is no review.
 */
export function readReview(metadata: SessionMetadata | undefined): BoardReview | undefined {
  const review = decodeReview(metadata?.review)

  if (Option.isNone(review) || !review.value.label.trim()) return undefined

  return {
    label: review.value.label.trim(),
    comments: count(review.value.comments),
    added: count(review.value.added),
    removed: count(review.value.removed),
  }
}
