import { expect, test } from "bun:test"
import type { InboxStatus } from "@/shell/titlebar/inbox-model"
import { runningCount, waitingCount } from "./badge"

const entries = (...statuses: InboxStatus[]) => statuses.map((status) => ({ status }))

test("counts the sessions waiting for an approval or an answer", () => {
  expect(waitingCount(entries("approval", "input", "approval"))).toBe(3)
})

test("working, finished, failed and read sessions do not count", () => {
  expect(waitingCount(entries("working", "done", "failed", "ready", "approval"))).toBe(1)
})

test("no sessions, no badge", () => {
  expect(waitingCount([])).toBe(0)
  expect(waitingCount(entries("working", "ready"))).toBe(0)
})

test("the running count is the sessions at work, and nothing else", () => {
  expect(runningCount(entries("working", "approval", "working", "done", "failed", "ready"))).toBe(2)
  expect(runningCount([])).toBe(0)
})
