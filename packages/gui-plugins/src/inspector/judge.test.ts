import { describe, expect, test } from "bun:test"
import { judgeStatus, type TraceMessage } from "./judge"

const user: TraceMessage = { type: "user" }

const working: TraceMessage = { type: "assistant" }

const finished: TraceMessage = { type: "assistant", finish: "stop" }

const step: TraceMessage = { type: "assistant", finish: "tool-calls" }

const steer = (round: number): TraceMessage => ({ type: "synthetic", metadata: { source: "judge", round } })

const parked: TraceMessage = { type: "synthetic", metadata: { source: "judge", round: 3, parked: true } }

const other: TraceMessage = { type: "synthetic", metadata: { source: "molly-learn" } }

describe("judgeStatus", () => {
  test("nothing without a message from the judge", () => {
    expect(judgeStatus([user, finished, other])).toBeUndefined()
  })

  test("a parked session needs the user until the user writes", () => {
    expect(judgeStatus([user, finished, parked])).toEqual({ state: "needs-you" })
    expect(judgeStatus([user, finished, parked, finished])).toEqual({ state: "needs-you" })
    expect(judgeStatus([user, finished, parked, user])).toBeUndefined()
  })

  test("a round shows while the worker is on what the judge sent back", () => {
    expect(judgeStatus([user, finished, steer(1)])).toEqual({ state: "round", round: 1 })
    expect(judgeStatus([user, finished, steer(2), working])).toEqual({ state: "round", round: 2 })
    expect(judgeStatus([user, finished, steer(2), step, step])).toEqual({ state: "round", round: 2 })
  })

  test("a finished turn after a round leaves no claim, because a pass is silent", () => {
    expect(judgeStatus([user, finished, steer(1), finished])).toBeUndefined()
  })
})
