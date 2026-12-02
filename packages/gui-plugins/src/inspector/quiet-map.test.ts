import { describe, expect, test } from "bun:test"
import type { ApprovalDecision, ApprovalRequest } from "@opencode/ui/approval-card"
import en from "./i18n/en"
import type { LearnedRow, SessionChrome } from "./model"
import { quietInspectorModel, type QuietInspectorInput } from "./quiet/map"

const t: QuietInspectorInput["t"] = (key, params) =>
  en[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? ""))

const input = (chrome: SessionChrome = {}, rest: Partial<QuietInspectorInput> = {}): QuietInspectorInput => ({
  t,
  chrome,
  changes: [],
  ...rest,
})

const candidate: ApprovalRequest = {
  type: "learn",
  name: "netswitch-race",
  summary: "Wait for the old core to close.",
  from: "the review of this session",
  flags: ["shell"],
  ref: "cand_1",
}

const learned = (row: Partial<LearnedRow>): LearnedRow => ({
  entry: "e1",
  name: "skill",
  summary: "does a thing",
  action: "create",
  undoable: true,
  undone: false,
  ...row,
})

describe("quietInspectorModel", () => {
  test("an empty chrome leaves every section out", () => {
    expect(quietInspectorModel(input())).toEqual({})
  })

  test("a learn candidate waits with Remember and Forget that decide it", () => {
    const decisions: [ApprovalRequest, ApprovalDecision][] = []

    const model = quietInspectorModel(
      input({ waiting: [candidate] }, { onDecide: (request, decision) => decisions.push([request, decision]) }),
    )

    expect(model.waiting?.title).toBe("Waiting for you")
    expect(model.waiting?.items).toHaveLength(1)

    const item = model.waiting!.items[0]!

    expect(item.ask).toBe("netswitch-race · Wait for the old core to close.")
    expect(item.flags).toEqual(["shell"])
    expect(item.primary.label).toBe("Remember")
    expect(item.secondary?.label).toBe("Forget")

    item.primary.onSelect?.()
    item.secondary?.onSelect?.()

    expect(decisions).toEqual([
      [candidate, "remember"],
      [candidate, "forget"],
    ])
  })

  test("requests other than learn candidates are not shown", () => {
    const brain: ApprovalRequest = { type: "brain", question: "Build?", context: "", source: "", answers: ["Build", "No"] }

    expect(quietInspectorModel(input({ waiting: [brain] })).waiting).toBeUndefined()
  })

  test("team states map to waiting, done or idle with the translated word", () => {
    const model = quietInspectorModel(
      input({
        team: [
          { name: "Opus", role: "brain", state: "waiting", word: "waiting" },
          { name: "Sonnet", role: "verifier", state: "done", word: "done" },
          { name: "Haiku", role: "scout", state: "running", word: "working" },
          { name: "Kimi", role: "advisor", state: "pending", word: "notCalled" },
        ],
      }),
    )

    expect(model.team?.title).toBe("Team")
    expect(model.team?.link.label).toBe("Details")
    expect(model.team?.members).toEqual([
      { name: "Opus", role: "brain", state: "waiting", label: "Waiting for you" },
      { name: "Sonnet", role: "verifier", state: "done", label: "Done" },
      { name: "Haiku", role: "scout", state: "idle", label: "Working" },
      { name: "Kimi", role: "advisor", state: "idle", label: "Not called" },
    ])
  })

  test("changes list files with counts, and the removed count only when there is one", () => {
    let opened = 0

    const model = quietInspectorModel(
      input(
        {},
        {
          changes: [
            { file: "a.ts", additions: 4, deletions: 2 },
            { file: "b.ts", additions: 7, deletions: 0 },
          ],
          onFullDiff: () => opened++,
        },
      ),
    )

    expect(model.changes?.title).toBe("Changes")
    expect(model.changes?.link.label).toBe("Full diff")
    expect(model.changes?.files).toEqual([
      { path: "a.ts", added: 4, removed: 2 },
      { path: "b.ts", added: 7, removed: undefined },
    ])

    model.changes?.link.onSelect?.()

    expect(opened).toBe(1)
  })

  test("learned offers Undo only for an undoable entry that is not undone", () => {
    const undone: string[] = []

    const model = quietInspectorModel(
      input(
        {
          learned: [
            learned({ entry: "e1" }),
            learned({ entry: "e2", undoable: false }),
            learned({ entry: "e3", undone: true }),
          ],
        },
        { onUndo: (entry) => undone.push(entry) },
      ),
    )

    expect(model.learned?.title).toEqual(["Learned", "today"])
    expect(model.learned?.items.map((item) => item.primary?.label)).toEqual(["Undo", undefined, undefined])
    expect(model.learned?.items.every((item) => item.secondary === undefined)).toBe(true)

    model.learned?.items[0]?.primary?.onSelect?.()

    expect(undone).toEqual(["e1"])
  })

  test("checks, plan and meter map only when present", () => {
    const model = quietInspectorModel(
      input({
        checkRows: [
          { name: "types", state: "done", result: "passed" },
          { name: "lint", state: "pending", result: "optional" },
        ],
        plan: [{ text: "Find the race", done: true }],
        context: { used: "64k", limit: "200k", cache: 82, cost: "$0.47", share: 32 },
      }),
    )

    expect(model.checks?.items).toEqual([
      { name: "types", state: "passed", note: "passed" },
      { name: "lint", state: "pending", note: "optional" },
    ])
    expect(model.checks?.link.label).toBe("Run again")
    expect(model.plan?.labels).toEqual({ done: "Done", notDone: "Not done" })
    expect(model.plan?.items).toEqual([{ text: "Find the race", done: true }])
    expect(model.meter).toEqual({ percent: 32, left: "64k of 200k · cache 82%", right: "$0.47" })
  })
})
