import { describe, expect, test } from "bun:test"
import { Plan } from "../src/molly-plan.js"

const plan = (...statuses: Plan.Status[]): Plan.Plan => statuses.map((status, index) => ({ content: `Step ${index + 1}`, status }))
const statuses = (steps: Plan.Plan) => steps.map((step) => step.status)
const ok = (result: Plan.Result) => {
  if (!result.ok) throw new Error(result.error)
  return result.plan
}
const error = (result: Plan.Result) => {
  if (result.ok) throw new Error("expected a rejected edit")
  return result.error
}
const items = (...contents: string[]) => contents.map((content) => ({ content }))

// The invariant of a settled plan: exactly one step in progress while any step is unfinished, none once all are done.
const settled = (steps: Plan.Plan) => {
  const active = steps.filter((step) => step.status === "in_progress").length
  expect(active).toBe(Plan.isOpen(steps) ? 1 : 0)
}

describe("Plan.apply: replace", () => {
  test("a new plan starts its first step", () => {
    const next = ok(Plan.apply([], { items: items("Read", "Edit", "Test") }))
    expect(statuses(next)).toEqual(["in_progress", "pending", "pending"])
  })

  test("keeps the statuses it was given", () => {
    const next = ok(
      Plan.apply([], {
        items: [
          { content: "Read", status: "completed" },
          { content: "Edit", status: "in_progress" },
          { content: "Test", status: "pending" },
        ],
      }),
    )
    expect(statuses(next)).toEqual(["completed", "in_progress", "pending"])
  })

  test("starts the first waiting step when none was marked", () => {
    const next = ok(
      Plan.apply([], {
        items: [
          { content: "Read", status: "completed" },
          { content: "Edit" },
          { content: "Test" },
        ],
      }),
    )
    expect(statuses(next)).toEqual(["completed", "in_progress", "pending"])
  })

  test("replaces the current plan, whatever it held", () => {
    const next = ok(Plan.apply(plan("completed", "in_progress", "pending"), { items: items("Only") }))
    expect(next).toEqual([{ content: "Only", status: "in_progress" }])
  })

  test("a finished list stays finished", () => {
    const next = ok(Plan.apply([], { items: [{ content: "Read", status: "completed" }] }))
    expect(statuses(next)).toEqual(["completed"])
  })

  test("trims text and carries the session of a step", () => {
    const id = `ses_${"b".repeat(26)}`
    const next = ok(Plan.apply([], { items: [{ content: "  Fix the tray  ", session: ` ${id} ` }] }))
    expect(next).toEqual([{ content: "Fix the tray", status: "in_progress", session: id }])
  })

  test("rejects two steps in progress", () => {
    const result = Plan.apply([], {
      items: [
        { content: "A", status: "in_progress" },
        { content: "B", status: "in_progress" },
      ],
    })
    expect(error(result)).toContain("Only one step")
  })

  test("rejects an empty plan, one over the limit and a step with no text", () => {
    expect(error(Plan.apply([], { items: [] }))).toContain("1 to 12")
    expect(error(Plan.apply([], { items: items(...Array.from({ length: 13 }, (_, index) => `S${index}`)) }))).toContain("13")
    expect(ok(Plan.apply([], { items: items(...Array.from({ length: 12 }, (_, index) => `S${index}`)) }))).toHaveLength(12)
    expect(error(Plan.apply([], { items: [{ content: "  " }] }))).toContain("Step 1")
  })
})

describe("Plan.apply: advance", () => {
  test("finishes the step in progress and starts the next", () => {
    const next = ok(Plan.apply(plan("in_progress", "pending", "pending"), { advance: true }))
    expect(statuses(next)).toEqual(["completed", "in_progress", "pending"])
  })

  test("goes through a whole plan, one step in progress throughout, then none", () => {
    let steps = ok(Plan.apply([], { items: items("A", "B", "C") }))
    const seen: string[][] = [statuses(steps)]
    for (let turn = 0; turn < 3; turn++) {
      steps = ok(Plan.apply(steps, { advance: true }))
      settled(steps)
      seen.push(statuses(steps))
    }
    expect(seen).toEqual([
      ["in_progress", "pending", "pending"],
      ["completed", "in_progress", "pending"],
      ["completed", "completed", "in_progress"],
      ["completed", "completed", "completed"],
    ])
  })

  test("starts the next waiting step even when an earlier one waits behind", () => {
    const next = ok(Plan.apply(plan("pending", "in_progress", "pending"), { advance: true }))
    expect(statuses(next)).toEqual(["in_progress", "completed", "pending"])
  })

  test("is rejected with nothing in progress, and with no plan", () => {
    expect(error(Plan.apply(plan("completed", "completed"), { advance: true }))).toContain("nothing to advance")
    expect(error(Plan.apply([], { advance: true }))).toContain("no plan")
    expect(error(Plan.apply(plan("in_progress"), { advance: false }))).toContain("must be true")
  })
})

describe("Plan.apply: done and start", () => {
  test("done and start move out of order", () => {
    const next = ok(Plan.apply(plan("in_progress", "pending", "pending", "pending"), { done: [2], start: 4 }))
    expect(statuses(next)).toEqual(["pending", "completed", "pending", "in_progress"])
    settled(next)
  })

  test("done alone passes the work to the first waiting step", () => {
    const next = ok(Plan.apply(plan("in_progress", "pending", "pending"), { done: [1] }))
    expect(statuses(next)).toEqual(["completed", "in_progress", "pending"])
  })

  test("done on the last waiting steps leaves nothing in progress", () => {
    const next = ok(Plan.apply(plan("completed", "in_progress", "pending"), { done: [2, 3] }))
    expect(statuses(next)).toEqual(["completed", "completed", "completed"])
  })

  test("done can name several steps and repeats of finished ones are harmless", () => {
    const next = ok(Plan.apply(plan("completed", "in_progress", "pending", "pending"), { done: [1, 2, 3] }))
    expect(statuses(next)).toEqual(["completed", "completed", "completed", "in_progress"])
  })

  test("start alone hands the work over and the old step waits again", () => {
    const next = ok(Plan.apply(plan("in_progress", "pending", "pending"), { start: 3 }))
    expect(statuses(next)).toEqual(["pending", "pending", "in_progress"])
  })

  test("start of the step already in progress changes nothing", () => {
    const steps = plan("completed", "in_progress", "pending")
    expect(ok(Plan.apply(steps, { start: 2 }))).toEqual(steps)
  })

  test("rejects numbers outside the plan, a repeat of done and start, and a finished start", () => {
    const steps = plan("in_progress", "pending", "completed")
    expect(error(Plan.apply(steps, { done: [4] }))).toContain("Step 4")
    expect(error(Plan.apply(steps, { done: [0] }))).toContain("Step 0")
    expect(error(Plan.apply(steps, { start: 9 }))).toContain("Step 9")
    expect(error(Plan.apply(steps, { done: [2], start: 2 }))).toContain("both")
    expect(error(Plan.apply(steps, { start: 3 }))).toContain("already done")
    expect(error(Plan.apply(steps, { done: [1.5] }))).toContain("does not exist")
  })

  test("a rejected edit does not touch the plan", () => {
    const steps = plan("in_progress", "pending")
    const before = JSON.stringify(steps)
    Plan.apply(steps, { done: [7] })
    expect(JSON.stringify(steps)).toBe(before)
  })
})

describe("Plan.apply: one form per call", () => {
  test("rejects nothing, and a mix", () => {
    const steps = plan("in_progress", "pending")
    expect(error(Plan.apply(steps, {}))).toContain("Not a mix")
    expect(error(Plan.apply(steps, { advance: true, done: [1] }))).toContain("Not a mix")
    expect(error(Plan.apply(steps, { items: items("A"), start: 1 }))).toContain("Not a mix")
  })
})

describe("Plan.finish", () => {
  test("completes every open step when asked to complete", () => {
    expect(statuses(Plan.finish(plan("completed", "in_progress", "pending"), { incomplete: "complete" }))).toEqual([
      "completed",
      "completed",
      "completed",
    ])
    expect(Plan.isOpen(Plan.finish(plan("pending"), { incomplete: "complete" }))).toBe(false)
    expect(Plan.finish([], { incomplete: "complete" })).toEqual([])
  })

  test("skips every open step when the turn ended before the work was done, and leaves finished ones alone", () => {
    const closed = Plan.finish(plan("completed", "in_progress", "pending", "skipped"), { incomplete: "skip" })
    expect(statuses(closed)).toEqual(["completed", "skipped", "skipped", "skipped"])
    expect(Plan.isOpen(closed)).toBe(false)
    expect(Plan.progress(closed)).toMatchObject({ done: 1, total: 4, current: undefined })
  })
})

describe("skipped steps", () => {
  test("count as closed: advance and settle pass over them, and no step is left in progress", () => {
    const next = ok(Plan.apply(plan("in_progress", "skipped", "pending"), { advance: true }))
    expect(statuses(next)).toEqual(["completed", "skipped", "in_progress"])
    settled(next)
    const last = ok(Plan.apply(next, { advance: true }))
    expect(statuses(last)).toEqual(["completed", "skipped", "completed"])
    expect(Plan.isOpen(last)).toBe(false)
  })

  test("a new plan may bring steps with an outcome already, and a skipped step can be started again", () => {
    const made = ok(Plan.apply([], { items: [{ content: "A", status: "skipped" }, { content: "B" }] }))
    expect(statuses(made)).toEqual(["skipped", "in_progress"])
    expect(statuses(ok(Plan.apply(made, { start: 1 })))).toEqual(["in_progress", "pending"])
  })

  test("summarize says how many were skipped", () => {
    expect(Plan.summarize(plan("completed", "skipped"))).toBe("Plan: 1 of 2 done, 1 skipped.")
  })
})

describe("limits", () => {
  test("a step's text is cut at 200 characters with an ellipsis", () => {
    const next = ok(Plan.apply([], { items: [{ content: "x".repeat(300) }] }))
    expect(next[0].content).toHaveLength(Plan.MAX_TEXT)
    expect(next[0].content.endsWith("…")).toBe(true)
    expect(ok(Plan.apply([], { items: [{ content: "y".repeat(200) }] }))[0].content).toHaveLength(200)
  })

  test("a session may be named only by its id", () => {
    const id = `ses_${"a".repeat(26)}`
    expect(ok(Plan.apply([], { items: [{ content: "A", session: id }] }))[0].session).toBe(id)
    expect(error(Plan.apply([], { items: [{ content: "A", session: "ses_short" }] }))).toContain("not a session id")
    expect(error(Plan.apply([], { items: [{ content: "A", session: "worker" }] }))).toContain("not a session id")
  })
})

describe("Plan.progress", () => {
  test("counts finished steps and names the one in progress", () => {
    const steps = plan("completed", "completed", "in_progress", "pending", "pending", "pending")
    expect(Plan.progress(steps)).toEqual({ done: 2, total: 6, current: { content: "Step 3", status: "in_progress" } })
    expect(Plan.summarize(steps)).toBe('Plan: 2 of 6 done. In progress: "Step 3".')
    expect(Plan.summarize(plan("completed"))).toBe("Plan: 1 of 1 done.")
  })
})

describe("stored plans", () => {
  const session = { id: "ses_one" }

  test("a plan written to metadata reads back, and keeps other keys", () => {
    const steps = plan("completed", "in_progress")
    const metadata = Plan.write({ ...session, metadata: { other: 1 } }, steps)
    expect(metadata.other).toBe(1)
    expect(Plan.read({ ...session, metadata })).toEqual(steps)
  })

  test("a plan stored for another session reads as none: forks inherit the metadata, not the plan", () => {
    const metadata = Plan.write({ id: "ses_parent" }, plan("in_progress"))
    expect(Plan.read({ id: "ses_child", metadata })).toEqual([])
  })

  test("an empty plan removes the record", () => {
    const metadata = Plan.write({ ...session, metadata: Plan.write(session, plan("in_progress")) }, [])
    expect(Plan.KEY in metadata).toBe(false)
  })

  test("parse drops what is not a step and defaults a bad status", () => {
    expect(Plan.parse("nope")).toEqual([])
    expect(Plan.parse([{ content: "A", status: "bogus" }, { content: "" }, 4, { content: "B", status: "completed", session: "ses_x" }])).toEqual([
      { content: "A", status: "pending" },
      { content: "B", status: "completed", session: "ses_x" },
    ])
  })
})
