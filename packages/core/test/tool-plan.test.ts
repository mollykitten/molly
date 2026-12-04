import { describe, expect } from "bun:test"
import { Effect, Layer, Stream } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Session } from "@opencode/core/session"
import { Tool } from "@opencode/core/tool"
import { PlanTool } from "@opencode/core/tool/plugin/plan"
import { Plan } from "@opencode/schema/molly-plan"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolDefinitions, toolIdentity, toolNodeReplacements } from "./lib/tool"

const sessionID = Session.ID.make("ses_plan_tool_test")
const otherID = Session.ID.make("ses_plan_tool_other")

const it = testEffect(AppNodeBuilder.build(Tool.node, toolNodeReplacements()))

// Session metadata kept in memory: what `get` returns is what `setMetadata` stored last.
const store = () => {
  const metadata = new Map<string, Record<string, unknown>>()
  const layer = Layer.succeed(Session.Service, {
    get: (id: Session.ID) => Effect.succeed({ id, metadata: metadata.get(id) }),
    setMetadata: (input: { sessionID: Session.ID; metadata: Record<string, unknown> }) =>
      Effect.sync(() => void metadata.set(input.sessionID, input.metadata)),
  } as unknown as Session.Interface)
  return { metadata, layer }
}

const setup = Effect.gen(function* () {
  const sessions = store()
  yield* registerToolPlugin(PlanTool.Plugin, { event: { subscribe: () => Stream.never } }).pipe(
    Effect.provide(sessions.layer),
    Effect.provide(permissionLayer({ assert: () => Effect.void })),
  )
  const registry = yield* Tool.Service
  const call = (input: unknown, id: Session.ID = sessionID) =>
    executeTool(registry, { sessionID: id, ...toolIdentity, call: { type: "tool-call", id: "call-plan", name: PlanTool.name, input } })
  return { registry, call, sessions }
})

const steps = (value: unknown) => (value as { plan: Plan.Plan }).plan.map((step) => step.status)

describe("PlanTool", () => {
  it.effect("is registered with the plan shape as its input", () =>
    Effect.gen(function* () {
      const { registry } = yield* setup
      const definition = (yield* toolDefinitions(registry)).find((tool) => tool.name === PlanTool.name)
      expect(PlanTool.name).toBe("update_plan")
      expect(definition?.inputSchema).toHaveProperty("properties.items.type", "array")
      expect(definition?.inputSchema).toHaveProperty("properties.advance.type", "boolean")
      expect(definition?.inputSchema).toHaveProperty("properties.done.type", "array")
      expect(definition?.inputSchema).toHaveProperty("properties.start")
    }),
  )

  it.effect("sets the plan, advances it, goes out of order and replaces it, keeping the result in the session", () =>
    Effect.gen(function* () {
      const { call, sessions } = yield* setup

      const first = yield* call({ items: [{ content: "Read" }, { content: "Edit" }, { content: "Test" }, { content: "Ship" }] })
      expect(first.status).toBe("completed")
      expect(steps(first.output)).toEqual(["in_progress", "pending", "pending", "pending"])
      expect(first.content).toEqual([{ type: "text", text: 'Plan: 0 of 4 done. In progress: "Read".' }])
      expect(first.metadata).toEqual({ plan: first.output.plan })

      const advanced = yield* call({ advance: true })
      expect(steps(advanced.output)).toEqual(["completed", "in_progress", "pending", "pending"])
      expect(advanced.content).toEqual([{ type: "text", text: 'Plan: 1 of 4 done. In progress: "Edit".' }])

      const skipped = yield* call({ done: [2], start: 4 })
      expect(steps(skipped.output)).toEqual(["completed", "completed", "pending", "in_progress"])
      expect(Plan.read({ id: sessionID, metadata: sessions.metadata.get(sessionID) })).toEqual(skipped.output.plan)

      const replaced = yield* call({ items: [{ content: "Only", status: "in_progress" }] })
      expect(replaced.output.plan).toEqual([{ content: "Only", status: "in_progress" }])

      const done = yield* call({ advance: true })
      expect(steps(done.output)).toEqual(["completed"])
      expect(done.content).toEqual([{ type: "text", text: "Plan: 1 of 1 done." }])
    }),
  )

  it.effect("rejects an edit with a message the agent can act on and keeps the plan", () =>
    Effect.gen(function* () {
      const { call, sessions } = yield* setup
      yield* call({ items: [{ content: "A" }, { content: "B" }] })
      const before = sessions.metadata.get(sessionID)

      for (const [input, message] of [
        [{ done: [5] }, "Step 5 does not exist"],
        [{ advance: true, done: [1] }, "Not a mix"],
        [{ items: [] }, "1 to 12"],
      ] as const) {
        const result = yield* call(input)
        expect(result.status).toBe("error")
        expect(result.error?.message).toContain(message)
      }
      expect(sessions.metadata.get(sessionID)).toEqual(before)

      const none = yield* call({ advance: true }, otherID)
      expect(none.error?.message).toContain("no plan")
    }),
  )

  it.effect("keeps the plans of sessions apart and keeps the other metadata of the session", () =>
    Effect.gen(function* () {
      const { call, sessions } = yield* setup
      sessions.metadata.set(sessionID, { "molly.subsession": { sessionID, name: "w" } })
      yield* call({ items: [{ content: "A" }, { content: "B" }] })
      yield* call({ items: [{ content: "Z" }] }, otherID)

      expect(sessions.metadata.get(sessionID)?.["molly.subsession"]).toEqual({ sessionID, name: "w" })
      expect(Plan.read({ id: sessionID, metadata: sessions.metadata.get(sessionID) })).toHaveLength(2)
      expect(Plan.read({ id: otherID, metadata: sessions.metadata.get(otherID) })).toHaveLength(1)
    }),
  )

  it.effect("calls that arrive together each see the plan the one before stored", () =>
    Effect.gen(function* () {
      const { call } = yield* setup
      yield* call({ items: [{ content: "A" }, { content: "B" }, { content: "C" }, { content: "D" }] })
      yield* Effect.all([call({ advance: true }), call({ advance: true }), call({ advance: true })], { concurrency: "unbounded" })
      const last = yield* call({ done: [4] })
      expect(steps(last.output)).toEqual(["completed", "completed", "completed", "completed"])
    }),
  )

  it.effect("finish closes the open steps and leaves a session without a plan alone", () =>
    Effect.gen(function* () {
      const { sessions } = yield* setup
      const session = (yield* Effect.service(Session.Service).pipe(Effect.provide(sessions.layer))) as Session.Interface
      yield* PlanTool.update(session, sessionID, { items: [{ content: "A" }, { content: "B" }] })
      const closed = yield* PlanTool.finish(session, sessionID)
      expect(closed.map((step) => step.status)).toEqual(["completed", "completed"])
      expect(Plan.read({ id: sessionID, metadata: sessions.metadata.get(sessionID) })).toEqual(closed)

      expect(yield* PlanTool.finish(session, otherID)).toEqual([])
      expect(sessions.metadata.has(otherID)).toBe(false)
    }),
  )
})
