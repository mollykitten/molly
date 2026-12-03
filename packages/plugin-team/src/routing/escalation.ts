export * as RoutingEscalation from "./escalation.js"

import type { Config, Ref } from "./config.js"

/**
 * What a session has failed at since the user last spoke. Every session has its own: a subagent whose checks keep
 * failing is offered the stronger model for itself, and the interactive session only when the judge reviews it.
 */
export interface Streak {
  /** Consecutive "not done" verdicts of the judge (its own round counter, which the user speaking resets). */
  readonly judge: number
  /** Consecutive tool calls that failed. Any success resets it. */
  readonly tools: number
  /** A switch was offered in this streak, whatever the answer: it is asked once, not on every turn. */
  readonly offered: boolean
}

export const FRESH: Streak = { judge: 0, tools: 0, offered: false }

export const onUser = (): Streak => FRESH
/** The judge's round is already a count of consecutive verdicts, so the larger of the two is the truth. */
export const onJudge = (streak: Streak, round: number): Streak => ({ ...streak, judge: Math.max(streak.judge, round) })
export const onTool = (streak: Streak, ok: boolean): Streak => ({ ...streak, tools: ok ? 0 : streak.tools + 1 })
export const onOffered = (streak: Streak): Streak => ({ ...streak, judge: 0, tools: 0, offered: true })

export type Why = "judge" | "tools"

export type Step =
  | { readonly action: "none" }
  | { readonly action: "ask"; readonly model: Ref; readonly why: Why; readonly count: number }
  | { readonly action: "switch"; readonly model: Ref; readonly why: Why; readonly count: number }

const same = (a: Ref, b: Ref) => a.providerID === b.providerID && a.id === b.id

/**
 * Whether the next main turn offers the stronger model. Nothing happens without a configured model, when the session
 * already runs on it, or once the question was asked in this streak. With `auto` on (global setting only) the answer is
 * `switch`; otherwise it is `ask`, and the switch happens only when the user accepts.
 */
export function decide(streak: Streak, config: Config, current: Ref | undefined): Step {
  const model = config.escalation.model
  if (model === undefined || streak.offered) return { action: "none" }
  if (current !== undefined && same(model, current)) return { action: "none" }
  const why: Why | undefined =
    streak.judge >= config.escalation.judgeFailures
      ? "judge"
      : streak.tools >= config.escalation.toolFailures
        ? "tools"
        : undefined
  if (why === undefined) return { action: "none" }
  const count = why === "judge" ? streak.judge : streak.tools
  return { action: config.escalation.auto ? "switch" : "ask", model, why, count }
}

/** The reason line of the card: what failed, in the user's words. */
export function reason(why: Why, count: number): string {
  return why === "judge"
    ? `The checks sent this work back ${count} times in a row.`
    : `${count} tool calls in a row failed.`
}
