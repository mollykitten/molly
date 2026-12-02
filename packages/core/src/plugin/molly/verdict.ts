export * as JudgeVerdict from "./verdict.js"

import { Option, Schema } from "effect"
import type { VerifyProfile } from "./verify-profile.js"

export type Kind = "done" | "not_done" | "needs_user"

export interface Verdict {
  readonly verdict: Kind
  /** Why, as short separate points. Never empty. */
  readonly reasons: ReadonlyArray<string>
  readonly nextStep?: string
}

const Reply = Schema.Struct({
  verdict: Schema.String,
  reasons: Schema.optionalKey(Schema.Array(Schema.String)),
  reason: Schema.optionalKey(Schema.String),
  next_step: Schema.optionalKey(Schema.String),
})
const decodeReply = Schema.decodeUnknownOption(Schema.fromJsonString(Reply))

// Reviewers drift from the requested words, and the goal loop's own words are close by.
const ALIASES: Record<string, Kind> = {
  done: "done",
  complete: "done",
  not_done: "not_done",
  "not done": "not_done",
  "not-done": "not_done",
  notdone: "not_done",
  continue: "not_done",
  incomplete: "not_done",
  needs_user: "needs_user",
  "needs user": "needs_user",
  "needs-user": "needs_user",
  needsuser: "needs_user",
  blocked: "needs_user",
}

/** Reads the reviewer's reply, which may wrap the JSON in a code fence or a sentence. Undefined when unusable. */
export function parse(text: string): Verdict | undefined {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start === -1 || end < start) return undefined
  const reply = Option.getOrUndefined(decodeReply(text.slice(start, end + 1)))
  if (reply === undefined) return undefined
  const verdict = ALIASES[reply.verdict.trim().toLowerCase()]
  if (verdict === undefined) return undefined
  const reasons = [...(reply.reasons ?? []), ...(reply.reason === undefined ? [] : [reply.reason])]
    .map((item) => item.trim())
    .filter((item) => item !== "")
  // A refusal with no reason gives the worker nothing to act on, so it is as good as no verdict.
  if (reasons.length === 0) return undefined
  const nextStep = reply.next_step?.trim()
  return { verdict, reasons, ...(nextStep ? { nextStep } : {}) }
}

/**
 * The reviewer's verdict after the hard rules. A model "done" never survives a required command that failed or was not
 * run, or a verify profile the worker changed: those are facts, not opinions.
 */
export function enforce(
  verdict: Verdict,
  input: { readonly gate: VerifyProfile.Gate; readonly profileTampered: boolean },
): Verdict {
  if (verdict.verdict !== "done") return verdict
  if (input.profileTampered)
    return {
      verdict: "needs_user",
      reasons: [
        "The verify profile (.molly/verify.json) changed during this work, so its checks cannot be trusted.",
        "Ask the user to review the change to the profile before the work is accepted.",
      ],
    }
  if (!input.gate.ok)
    return {
      verdict: "not_done",
      reasons: input.gate.blocking.map((item) => `Required check not passing: ${item}`),
      nextStep: "Make the required checks pass, then report again.",
    }
  return verdict
}
