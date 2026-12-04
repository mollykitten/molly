import { describe, expect, test } from "bun:test"
import { SubsessionStatus as S } from "./status.js"

describe("sub-session status machine", () => {
  test("a turn runs from start to idle", () => {
    let status: S.Status = "starting"
    status = S.next(status, { type: "turn.started" })
    expect(status).toBe("working")
    status = S.next(status, { type: "turn.succeeded" })
    expect(status).toBe("idle")
  })

  test("a question holds the session until it is answered, and only while it works", () => {
    expect(S.next("working", { type: "asked" })).toBe("waiting")
    expect(S.next("waiting", { type: "answered" })).toBe("working")
    // An answer to nothing, or a question on an idle session, changes nothing.
    expect(S.next("idle", { type: "asked" })).toBe("idle")
    expect(S.next("idle", { type: "answered" })).toBe("idle")
  })

  test("a failed or stopped session starts again on the next turn", () => {
    expect(S.next("working", { type: "turn.failed" })).toBe("failed")
    expect(S.next("failed", { type: "turn.started" })).toBe("working")
    expect(S.next("waiting", { type: "turn.interrupted" })).toBe("stopped")
    expect(S.next("stopped", { type: "turn.started" })).toBe("working")
  })

  test("the status is read from the record the session carries", () => {
    expect(S.derive({ waiting: false })).toBe("starting")
    expect(S.derive({ busy: 10, waiting: false })).toBe("working")
    expect(S.derive({ busy: 10, waiting: true })).toBe("waiting")
    // `idle` still holds the previous run's end while a new run is busy.
    expect(S.derive({ busy: 20, idle: 15, outcome: "succeeded", waiting: false })).toBe("working")
    expect(S.derive({ busy: 10, idle: 15, outcome: "succeeded", waiting: false })).toBe("idle")
    expect(S.derive({ busy: 10, idle: 15, outcome: "failed", waiting: false })).toBe("failed")
    expect(S.derive({ busy: 10, idle: 15, outcome: "interrupted", waiting: false })).toBe("stopped")
  })

  test("the parent is woken only by the last session that stops working", () => {
    const children: S.Child[] = [
      { id: "a", status: "idle" },
      { id: "b", status: "working" },
      { id: "c", status: "starting" },
    ]
    expect(S.onEnded(children, "a")).toEqual({ wake: false, stillWorking: ["b", "c"] })
    // A sibling waiting on the user is not working: it does not hold the parent back.
    expect(S.onEnded([{ id: "a", status: "idle" }, { id: "b", status: "waiting" }], "a")).toEqual({ wake: true, stillWorking: [] })
    expect(S.onEnded([{ id: "a", status: "working" }], "a")).toEqual({ wake: true, stillWorking: [] })
  })

  test("the limit counts working and waiting sessions, not finished ones", () => {
    const children: S.Child[] = [
      { id: "a", status: "working" },
      { id: "b", status: "waiting" },
      { id: "c", status: "idle" },
      { id: "d", status: "failed" },
    ]
    expect(S.canStart(children, 3)).toBe(true)
    expect(S.canStart(children, 2)).toBe(false)
  })

  test("a message waits its turn behind work in progress and goes straight in when the session is idle", () => {
    expect(S.deliveryFor("working")).toBe("queue")
    expect(S.deliveryFor("waiting")).toBe("queue")
    expect(S.deliveryFor("starting")).toBe("queue")
    expect(S.deliveryFor("idle")).toBe("steer")
    expect(S.deliveryFor("failed")).toBe("steer")
  })
})
