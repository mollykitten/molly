export * as PlanTool from "./plan.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Plan } from "@opencode/schema/molly-plan"
import { Effect, Schema, Semaphore } from "effect"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import { toolFailure } from "../runtime.js"
import DESCRIPTION from "../plan.txt"

export const name = "update_plan"

export const Input = Plan.Input

export const Output = Schema.Struct({ plan: Schema.Array(Plan.Step) })
export type Output = typeof Output.Type

// A call reads the plan the one before it stored. Calls of one turn can arrive together, and the end of a turn closes the
// plan while a late call may still be on its way, so every read and write of a stored plan goes through this one gate.
const gate = Semaphore.makeUnsafe(1)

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
  }).pipe(gate.withPermits(1))

/**
 * Closes every open step of the session's plan at the end of a turn and returns the plan as it is now. `incomplete`
 * says what the open steps become: `skip` marks them `skipped` (the turn ended before the work was done, so the plan
 * claims nothing it did not do), `complete` marks them `completed`. A session with no open step is left alone.
 */
export const finish = (sessions: Session.Interface, sessionID: Session.ID, options: { readonly incomplete: "complete" | "skip" }) =>
  Effect.gen(function* () {
    const session = yield* sessions.get(sessionID)
    const plan = Plan.read(session)
    if (!Plan.isOpen(plan)) return plan
    const closed = Plan.finish(plan, options)
    yield* sessions.setMetadata({ sessionID, metadata: Plan.write(session, closed) })
    return closed
  }).pipe(gate.withPermits(1))

export const Plugin = {
  id: "molly.tool.plan",
  effect: Effect.fn("PlanTool.Plugin")(function* (ctx: Context) {
    const sessions = yield* Session.Service
    const permission = yield* Permission.Service

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name,
          options: { codemode: false },
          description: DESCRIPTION,
          input: Input,
          output: Output,
          execute: (input, context) =>
            permission
              .assert({
                action: name,
                resources: ["*"],
                save: ["*"],
                ...Permission.invocation(context),
              })
              .pipe(
                Effect.flatMap(() => update(sessions, context.sessionID, input)),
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
