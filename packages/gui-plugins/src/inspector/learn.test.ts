import { describe, expect, test } from "bun:test"
import type { Learn } from "@opencode/plugin-molly-learn/rpc"
import { learnChrome } from "./learn"

const state: Learn.State = {
  staged: [
    { id: "c_1", name: "release-notes", kind: "create", summary: "Write release notes.", why: "corrected", source: "assistant", flags: ["shell-exec"], created: 1 },
    { id: "c_2", name: "commit-style", kind: "patch", summary: "", why: "Keep subjects short.", source: "review", flags: [], created: 2 },
  ],
  today: [{ entry: "l_1", name: "release-notes", action: "create", summary: "Write release notes.", ts: 3, undoable: true }],
}

describe("learnChrome", () => {
  test("staged candidates become learn cards with their flags, in order, and the ids follow", () => {
    const chrome = learnChrome(state, (key) => key)

    expect(chrome.ids).toEqual(["c_1", "c_2"])
    expect(chrome.waiting).toEqual([
      { type: "learn", name: "release-notes", summary: "Write release notes.", from: "learned.from.assistant", flags: ["shell-exec"] },
      { type: "learn", name: "commit-style", summary: "Keep subjects short.", from: "learned.from.review", flags: [] },
    ])
  })

  test("today's changes become the learned rows", () => {
    expect(learnChrome(state, (key) => key).learned).toEqual([
      { entry: "l_1", name: "release-notes", summary: "Write release notes.", action: "create", undoable: true },
    ])
  })
})
