import { describe, expect, test } from "bun:test"
import type { Learn } from "@molly/plugin-learn/rpc"
import { learnChrome } from "./learn"

const state: Learn.State = {
  applied: [],
  staged: [
    { id: "c_1", name: "release-notes", kind: "create", summary: "Write release notes.", content: "---\nname: release-notes\n---\nbody", why: "corrected", source: "assistant", flags: ["shell-exec"], created: 1 },
    { id: "c_2", name: "commit-style", kind: "patch", summary: "", content: "text", why: "Keep subjects short.", source: "review", flags: [], created: 2 },
  ],
  today: [{ entry: "l_1", name: "release-notes", action: "create", summary: "Write release notes.", ts: 3, undoable: true, undone: false }],
}

describe("learnChrome", () => {
  test("a support file's card names the file and says when it is a removal", () => {
    const base = { ...state.staged[1]!, kind: "file" as const, file: "scripts/list.sh", why: "Out of date." }
    const chrome = learnChrome({ applied: [], staged: [base, { ...base, id: "c_3", remove: true }], today: [] }, (key, params) => `${key} ${params?.file ?? ""}`)

    expect(chrome.waiting).toMatchObject([
      { summary: "learned.file.write scripts/list.sh. Out of date." },
      { summary: "learned.file.remove scripts/list.sh. Out of date." },
    ])
  })

  test("staged candidates become learn cards with their flags, in order, and the ids follow", () => {
    const chrome = learnChrome(state, (key) => key)

    expect(chrome.waiting).toEqual([
      {
        type: "learn",
        name: "release-notes",
        summary: "Write release notes.",
        from: "learned.from.assistant",
        flags: ["shell-exec"],
        detail: "---\nname: release-notes\n---\nbody",
        ref: "c_1",
      },
      { type: "learn", name: "commit-style", summary: "Keep subjects short.", from: "learned.from.review", flags: [], detail: "text", ref: "c_2" },
    ])
  })

  test("today's changes become the learned rows", () => {
    expect(learnChrome(state, (key) => key).learned).toEqual([
      { entry: "l_1", name: "release-notes", summary: "Write release notes.", action: "create", undoable: true, undone: false },
    ])
  })
})
