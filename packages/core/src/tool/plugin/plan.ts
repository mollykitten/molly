export * as PlanTool from "./plan.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Plan } from "@opencode/schema/molly-plan"
import { Effect, Schema, Semaphore } from "effect"
import { Session } from "../../session.js"
import { toolFailure } from "../runtime.js"
import DESCRIPTION from "../plan.txt"

export const name = "update_plan"

export const Input = Plan.Input

export const Output = Schema.Struct({ plan: Schema.Array(Plan.Step) })
export type Output = typeof Output.Type

/**
 * Applies `input` to the plan stored in the session's metadata and stores the result. Sessions' plans are separate even
 * though children and forks inherit their parent's metadata: a stored plan counts only for the session it names.
 */
export const update = (sessions: Session.Interface, sessionID: Session.ID, input: Plan.Input) =>
  Effect.gen(function* () {
    const session = yield* sessions.get(sessionID)
    const result = Plan.apply(Plan.read(session), input)
    if (!result.ok) return yield* new ToolFailure({ message: result.error })
    yield* sessions.setMetadata({ sessionID, metadata: Plan.write(session, result.plan) })
    return result.plan
  })

/** Closes every open step of the session's plan: the end of a turn. Returns the plan as it is now; a session with none is left alone. */
export const finish = (sessions: Session.Interface, sessionID: Session.ID) =>
  Effect.gen(function* () {
    const session = yield* sessions.get(sessionID)
    const plan = Plan.read(session)
    if (!Plan.isOpen(plan)) return plan
    const closed = Plan.finish(plan)
    yield* sessions.setMetadata({ sessionID, metadata: Plan.write(session, closed) })
    return closed
  })

export const Plugin = {
  id: "molly.tool.plan",
  effect: Effect.fn("PlanTool.Plugin")(function* (ctx: Context) {
    const sessions = yield* Session.Service
    // Calls of one turn can arrive together; each reads the plan the one before it stored.
    const gate = Semaphore.makeUnsafe(1)

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name,
          options: { codemode: false },
          description: DESCRIPTION,
          input: Input,
          output: Output,
          execute: (input, context) =>
            update(sessions, context.sessionID, input).pipe(
              gate.withPermits(1),
              Effect.mapError(toolFailure("Unable to update the plan")),
              Effect.map((plan) => ({
                output: { plan },
                content: Plan.summarize(plan),
                metadata: { plan },
              })),
            ),
        })
      })
      .pipe(Effect.orDie)
  }),
}
