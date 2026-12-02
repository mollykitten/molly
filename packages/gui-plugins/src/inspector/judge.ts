import { Option, Schema } from "effect"
import type { SessionChrome } from "./model"

/** The part of a session message the judge's trace needs. A `Session.Message` satisfies it. */
export type TraceMessage = {
  readonly type: string
  readonly metadata?: unknown
  readonly finish?: unknown
}

/** What the judge puts on the synthetic message it sends: the round, and `parked` once it hands the work to the user. */
const JudgeMetadata = Schema.Struct({
  source: Schema.Literal("judge"),
  round: Schema.optionalKey(Schema.Number),
  parked: Schema.optionalKey(Schema.Boolean),
})

const decode = Schema.decodeUnknownOption(JudgeMetadata)

const fromJudge = (message: TraceMessage) => message.type === "synthetic" && Option.isSome(decode(message.metadata))

/**
 * What the judge's own messages in the transcript say about its state. The judge speaks only when it sends work back
 * (`round`) or hands it to the user (`parked`); a pass is silent, and it publishes no status of its own. So this
 * reports only what the transcript proves:
 * - parked: waiting for the user, until the user writes again (the judge starts over then);
 * - a round: the worker is working on what the judge sent back;
 * - nothing once the worker finished a turn after that message, because the judge's next answer, if it was a pass, left no trace.
 */
export function judgeStatus(messages: readonly TraceMessage[]): SessionChrome["checks"] {
  const at = messages.findLastIndex(fromJudge)
  const latest = Option.flatMap(Option.fromNullishOr(messages[at]), (message) => decode(message.metadata))

  if (Option.isNone(latest)) return undefined

  const after = messages.slice(at + 1)

  if (after.some((message) => message.type === "user")) return undefined

  if (latest.value.parked) return { state: "needs-you" }

  // A step that ends in tool calls is the worker still working; only a step that stops, fails or hits a limit ends the turn.
  if (after.some((message) => message.type === "assistant" && message.finish !== undefined && message.finish !== "tool-calls")) return undefined

  const round = latest.value.round

  return round === undefined ? undefined : { state: "round", round }
}
