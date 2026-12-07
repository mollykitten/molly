export * as Plan from "./molly-plan.js"

import { Schema } from "effect"
import type { SessionMetadata } from "./session-metadata.js"

/**
 * The working plan of a session: a short list of steps the agent keeps current while it works, and the window pins under
 * the last message. The agent edits it with `update_plan`; this module is the one place that says what an edit means, so
 * the tool, the tests and anything that closes a plan at the end of a turn agree.
 *
 * A step is waiting (`pending`), under way (`in_progress`), done (`completed`) or dropped (`skipped`: not done, or cancelled).
 * The list always holds exactly one step in progress while any step is unfinished, and none once all are closed.
 */

export const Status = Schema.Literals(["pending", "in_progress", "completed", "skipped"]).annotate({ identifier: "Plan.Status" })
export type Status = typeof Status.Type

export const Step = Schema.Struct({
  content: Schema.String.annotate({ description: "A short imperative phrase naming the step." }),
  status: Status,
  /** The sub-session that does this step, by session id; the window shows its live status next to the step. */
  session: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "Plan.Step" })
export type Step = typeof Step.Type

type Steps = ReadonlyArray<Step>
export type Plan = Steps

export const MIN_STEPS = 1
export const MAX_STEPS = 12

/** The longest a step's text goes; more is cut with an ellipsis. */
export const MAX_TEXT = 200

/** The shape of a session id (`ses_` and 26 characters), which is all a step may name as the session that does it. */
const SESSION_ID = /^ses_[A-Za-z0-9]{26}$/

/** Metadata key under which the server keeps a session's plan, next to the id of the session it belongs to. */
export const KEY = "molly.plan"

const Item = Schema.Struct({
  content: Schema.String.annotate({ description: "What the step does, a few words in the imperative." }),
  status: Schema.optionalKey(
    Status.annotate({ description: "Where the step stands; leave it out for a step that has not started." }),
  ),
  session: Schema.optionalKey(
    Schema.String.annotate({ description: "A sub-session working on this step, by session id; its state shows beside the step." }),
  ),
})

/** What the agent sends. Exactly one form per call: `items`, or `advance`, or `done` and/or `start`. */
export const Input = Schema.Struct({
  items: Schema.optionalKey(
    Schema.Array(Item).annotate({
      description: `A fresh checklist of ${MIN_STEPS} to ${MAX_STEPS} steps that takes the place of the current one.`,
    }),
  ),
  advance: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "Set true when the current step is finished: it closes and the next waiting step opens." }),
  ),
  done: Schema.optionalKey(
    Schema.Array(Schema.Number).annotate({ description: "Numbers of steps that are finished, counting the first step as 1." }),
  ),
  start: Schema.optionalKey(
    Schema.Number.annotate({ description: "Number of a waiting step to work on now, counting the first step as 1." }),
  ),
}).annotate({ identifier: "Plan.Input" })
export type Input = typeof Input.Type

export type Result = { readonly ok: true; readonly plan: Steps } | { readonly ok: false; readonly error: string }

const fail = (error: string): Result => ({ ok: false, error })

/** A plan after one edit: nothing is left in progress while a step waits, and the first waiting step takes over otherwise. */
function settle(steps: Steps): Steps {
  const active = steps.findIndex((step) => step.status === "in_progress")
  if (active >= 0) return steps
  const next = steps.findIndex((step) => step.status === "pending")
  if (next < 0) return steps
  return steps.map((step, index) => (index === next ? { ...step, status: "in_progress" as const } : step))
}

const withStatus = (step: Step, status: Status): Step => ({ ...step, status })

function replace(items: NonNullable<Input["items"]>): Result {
  if (items.length < MIN_STEPS || items.length > MAX_STEPS)
    return fail(`A plan has ${MIN_STEPS} to ${MAX_STEPS} steps; this one has ${items.length}.`)
  const steps: Step[] = []
  for (const [index, item] of items.entries()) {
    const text = item.content.trim()
    if (!text) return fail(`Step ${index + 1} has no text.`)
    const step: Step = {
      content: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1).trimEnd()}…` : text,
      status: item.status ?? "pending",
    }
    const session = item.session?.trim()
    if (session && !SESSION_ID.test(session)) return fail(`Step ${index + 1} names "${session}", which is not a session id.`)
    steps.push(session ? { ...step, session } : step)
  }
  const active = steps.filter((step) => step.status === "in_progress").length
  if (active > 1) return fail(`Only one step can be in progress; ${active} are marked so.`)
  return { ok: true, plan: settle(steps) }
}

function validIndex(plan: Steps, number: unknown): number | undefined {
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1 || number > plan.length) return undefined
  return number - 1
}

/** One edit of a plan. A rejected edit leaves the plan as it was and says why in a sentence the agent can act on. */
export function apply(plan: Steps, input: Input): Result {
  const forms = [input.items !== undefined, input.advance !== undefined, input.done !== undefined || input.start !== undefined]
  if (forms.filter(Boolean).length !== 1)
    return fail("Send either items (the whole plan), or advance, or done and start. Not a mix, and not nothing.")

  if (input.items !== undefined) return replace(input.items)

  if (plan.length === 0) return fail("There is no plan yet. Send items first.")

  if (input.advance !== undefined) {
    if (!input.advance) return fail("advance must be true.")
    const current = plan.findIndex((step) => step.status === "in_progress")
    if (current < 0) return fail("No step is in progress, so there is nothing to advance.")
    return { ok: true, plan: settle(plan.map((step, index) => (index === current ? withStatus(step, "completed") : step))) }
  }

  const finished = new Set<number>()
  for (const number of input.done ?? []) {
    const index = validIndex(plan, number)
    if (index === undefined) return fail(`Step ${String(number)} does not exist; the plan has ${plan.length}.`)
    finished.add(index)
  }

  let started: number | undefined
  if (input.start !== undefined) {
    started = validIndex(plan, input.start)
    if (started === undefined) return fail(`Step ${String(input.start)} does not exist; the plan has ${plan.length}.`)
    if (finished.has(started)) return fail(`Step ${input.start} cannot be both done and started.`)
    if (plan[started].status === "completed") return fail(`Step ${input.start} is already done.`)
  }

  const next = plan.map((step, index): Step => {
    if (finished.has(index)) return withStatus(step, "completed")
    if (index === started) return withStatus(step, "in_progress")
    // Starting a step hands the work over: the one that was in progress goes back to waiting.
    if (started !== undefined && step.status === "in_progress") return withStatus(step, "pending")
    return step
  })
  return { ok: true, plan: settle(next) }
}

/**
 * The plan at the end of a turn: every step still open is closed, as `completed` or, when the turn ended before the work
 * was done, as `skipped`, so a plan never claims more than happened.
 */
export function finish(plan: Steps, options: { readonly incomplete: "complete" | "skip" }): Steps {
  const closed: Status = options.incomplete === "skip" ? "skipped" : "completed"
  return plan.map((step) => (step.status === "completed" || step.status === "skipped" ? step : withStatus(step, closed)))
}

/** A plan with a step that is waiting or under way. */
export const isOpen = (plan: Steps) => plan.some((step) => step.status === "pending" || step.status === "in_progress")

export const current = (plan: Steps): Step | undefined => plan.find((step) => step.status === "in_progress")

/** How far along a plan is: `done` of `total`, and the step in progress. */
export function progress(plan: Steps) {
  return {
    done: plan.filter((step) => step.status === "completed").length,
    total: plan.length,
    current: current(plan),
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isStatus = (value: unknown): value is Status =>
  value === "pending" || value === "in_progress" || value === "completed" || value === "skipped"

/** A plan as the open JSON of tool metadata or session metadata holds it; anything that is not a plan reads as none. */
export function parse(value: unknown): Steps {
  if (!Array.isArray(value)) return []
  return value.flatMap((item): Step[] => {
    if (!isRecord(item) || typeof item.content !== "string" || !item.content.trim()) return []
    const session = typeof item.session === "string" && item.session ? { session: item.session } : {}
    return [{ content: item.content, status: isStatus(item.status) ? item.status : "pending", ...session }]
  })
}

/** A session's stored plan: `metadata` is the session's metadata; the record counts only if it names `sessionID` as its own. */
export function read(session: { readonly id: string; readonly metadata?: Readonly<Record<string, unknown>> }): Steps {
  const record = session.metadata?.[KEY]
  if (!isRecord(record) || record.sessionID !== session.id) return []
  return parse(record.steps)
}

/** The metadata of a session with `plan` stored in it; an empty plan removes the record. */
export function write(
  session: { readonly id: string; readonly metadata?: Readonly<Record<string, unknown>> },
  plan: Steps,
): SessionMetadata {
  const { [KEY]: _previous, ...rest } = session.metadata ?? {}
  // SAFETY: the metadata held only JSON, and a plan is strings only, with no undefined fields.
  if (plan.length === 0) return rest as SessionMetadata
  return { ...rest, [KEY]: { sessionID: session.id, steps: plan } } as SessionMetadata
}

/** One line for the agent: how far the plan is and what is in progress. */
export function summarize(plan: Steps): string {
  const { done, total, current } = progress(plan)
  if (total === 0) return "No plan."
  const skipped = plan.filter((step) => step.status === "skipped").length
  if (!current) return `Plan: ${done} of ${total} done${skipped ? `, ${skipped} skipped` : ""}.`
  return `Plan: ${done} of ${total} done. In progress: ${JSON.stringify(current.content)}.`
}
