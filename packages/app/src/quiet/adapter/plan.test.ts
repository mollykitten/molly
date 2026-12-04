import { describe, expect, test } from "bun:test"
import type { JsonValue, SessionMessageInfo } from "@opencode/client/promise"
import { Plan } from "@opencode/schema/molly-plan"
import { planModel, sessionPlan, sidebarProgress, transcriptPlan } from "./plan"
import { buildQuietTurns, type QuietTurnsInput } from "./turns"

type Part = { [key: string]: JsonValue }

// SAFETY: a fixture holds the fields the code under test reads and stands in for the whole wire object.
const fixture = <T>(value: Part | readonly Part[]) => value as T

const step = (content: string, status: Plan.Status, session?: string): Plan.Step =>
  session ? { content, status, session } : { content, status }

const call = (id: string, plan: Plan.Plan, status: "completed" | "error" = "completed") =>
  fixture<Part>({
    type: "tool",
    id,
    name: "update_plan",
    time: { created: 1000, completed: 2000 },
    state:
      status === "completed"
        ? { status, input: {}, content: [{ type: "text", text: "ok" }], metadata: { plan: plan.map((item) => ({ ...item })) } }
        : { status, input: {}, error: { type: "unknown", message: "Step 9 does not exist" } },
  })

const assistant = (id: string, content: Part[]) => fixture<Part>({ id, type: "assistant", content, time: { created: 1000 } })

const messages = (...items: Part[]) => fixture<SessionMessageInfo[]>(items)

const three = (...statuses: Plan.Status[]) => statuses.map((status, index) => step(`Step ${index + 1}`, status))

describe("transcriptPlan", () => {
  test("is the plan the latest completed call reported", () => {
    const found = transcriptPlan(
      messages(
        assistant("a", [call("t1", three("in_progress", "pending", "pending"))]),
        assistant("b", [call("t2", three("completed", "in_progress", "pending"))]),
      ),
    )

    expect(found?.map((item) => item.status)).toEqual(["completed", "in_progress", "pending"])
  })

  test("skips a rejected call and a message with no call", () => {
    const found = transcriptPlan(
      messages(
        assistant("a", [call("t1", three("completed", "in_progress", "pending"))]),
        assistant("b", [call("t2", [], "error")]),
        assistant("c", [{ type: "text", text: "hello" }]),
      ),
    )

    expect(found?.map((item) => item.status)).toEqual(["completed", "in_progress", "pending"])
  })

  test("is none when no call is in the messages", () => {
    expect(transcriptPlan(messages(assistant("a", [{ type: "text", text: "hello" }])))).toBeUndefined()
    expect(transcriptPlan([])).toBeUndefined()
  })
})

describe("sessionPlan", () => {
  const stored = { id: "ses_x", metadata: Plan.write({ id: "ses_x" }, three("completed", "in_progress")) }

  test("takes the transcript's plan first and the session's own record when the transcript has none", () => {
    const withCall = messages(assistant("a", [call("t1", three("in_progress", "pending", "pending"))]))
    expect(sessionPlan({ messages: withCall, session: stored })).toHaveLength(3)
    expect(sessionPlan({ messages: [], session: stored })).toHaveLength(2)
    expect(sessionPlan({ messages: [], session: undefined })).toEqual([])
  })
})

describe("sidebarProgress", () => {
  test("counts the steps done while the plan has steps left, and says nothing of a finished or absent plan", () => {
    const metadata = (plan: Plan.Plan) => ({ id: "ses_x", metadata: Plan.write({ id: "ses_x" }, plan) })
    expect(sidebarProgress(metadata(three("completed", "completed", "in_progress")))).toEqual({ done: 2, total: 3 })
    expect(sidebarProgress(metadata(three("completed", "completed", "completed")))).toBeUndefined()
    expect(sidebarProgress({ id: "ses_x" })).toBeUndefined()
  })
})

describe("planModel", () => {
  type Key = Parameters<Parameters<typeof planModel>[0]["t"]>[0]

  const labels = {
    title: "Plan",
    count: "{{done}} of {{total}}",
    "status.pending": "To do",
    "status.in_progress": "In progress",
    "status.completed": "Done",
    "child.working": "Working",
    "child.idle": "Idle",
    "child.waiting": "Waiting",
    "child.failed": "Failed",
  } satisfies Record<Key, string>

  const build = (plan: Plan.Plan, open = false) =>
    planModel({
      plan,
      open,
      onToggle: () => {},
      t: (key, params) => labels[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? "")),
      childStatus: (id) => (id === "ses_child" ? "working" : undefined),
    })

  test("reads 3 of 6 and names the step in progress", () => {
    const model = build(
      ["a", "b", "c", "d", "e", "f"].map((name, index) => step(name, index < 3 ? "completed" : index === 3 ? "in_progress" : "pending")),
    )

    expect(model?.count).toBe("3 of 6")
    expect(model?.current).toEqual({ text: "d", status: "in_progress" })
  })

  test("speaks of the next waiting step, then the last done one, when none is in progress", () => {
    expect(build([step("a", "completed"), step("b", "pending")])?.current.text).toBe("b")
    expect(build([step("a", "completed"), step("b", "completed")])?.current).toEqual({ text: "b", status: "completed" })
  })

  test("gives each step its label, and the state of the sub-session that does it", () => {
    const model = build([step("write", "in_progress", "ses_child"), step("review", "pending", "ses_gone")], true)
    expect(model?.steps.map((item) => item.statusLabel)).toEqual(["In progress", "To do"])
    expect(model?.steps[0].child).toEqual({ status: "working", label: "Working" })
    expect(model?.steps[1].child).toBeUndefined()
    expect(model?.open).toBe(true)
  })

  test("is nothing for an empty plan", () => {
    expect(build([])).toBeUndefined()
  })
})

describe("the transcript", () => {
  const t: QuietTurnsInput["t"] = (key) => key

  test("holds no rows for update_plan calls: the plan has its own place", () => {
    const turns = buildQuietTurns({
      messages: messages(
        assistant("a", [
          { type: "text", text: "Starting." },
          call("t1", three("in_progress", "pending")),
          fixture<Part>({
            type: "tool",
            id: "t2",
            name: "read",
            time: { created: 1000, completed: 1500 },
            state: { status: "completed", input: { path: "a.ts" }, content: [{ type: "text", text: "x" }] },
          }),
          call("t3", three("completed", "in_progress")),
        ]),
        assistant("b", [call("t4", three("completed", "completed"))]),
      ),
      expanded: new Set(),
      onToggle: () => {},
      working: false,
      t,
    })

    const groups = turns.flatMap((turn) => (turn.type === "assistant" ? turn.blocks.filter((block) => block.type === "actions") : []))
    expect(groups).toHaveLength(1)
    expect(groups[0].type === "actions" ? groups[0].rows.map((row) => row.label) : []).toEqual(["read"])
    // A message that only updated the plan has nothing to show.
    expect(turns.filter((turn) => turn.type === "assistant" && turn.id === "b")).toEqual([])
  })
})
