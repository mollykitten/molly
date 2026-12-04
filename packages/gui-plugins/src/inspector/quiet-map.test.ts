import { describe, expect, test } from "bun:test"
import type { ApprovalDecision, ApprovalRequest } from "@opencode/ui/approval-card"
import en from "./i18n/en"
import type { LearnedRow, RepoRow, SessionChrome } from "./model"
import { quietInspectorModel, quietReposModel, type QuietInspectorInput, type QuietLinksInput } from "./quiet/map"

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

describe("linked repos", () => {
  const repo = (row: Partial<RepoRow>): RepoRow => ({ name: "client", role: "client", branch: "main", path: "/dev/sota-client", state: "ok", ...row })

  test("no repos leave the section and the chip out", () => {
    expect(quietInspectorModel(input()).repos).toBeUndefined()
    expect(quietReposModel({ t, repos: undefined })).toBeUndefined()
    expect(quietReposModel({ t, repos: [] })).toBeUndefined()
  })

  test("the inspector lists each repo with its role, branch and path", () => {
    const model = quietInspectorModel(input({ repos: [repo({}), repo({ name: "core", role: undefined, branch: undefined, path: "/dev/kittencore" })] }))

    expect(model.repos?.title).toBe("Repos")
    expect(model.repos?.items).toEqual([
      { name: "client", role: "client", branch: "main", path: "/dev/sota-client" },
      { name: "core", path: "/dev/kittencore" },
    ])
  })

  test("a repo that cannot be used says why, and the chip turns to attention", () => {
    const rows = [
      repo({ name: "a", state: "unapproved" }),
      repo({ name: "b", state: "missing" }),
      repo({ name: "c", state: "invalid", problem: "/x is not a directory." }),
    ]

    const model = quietInspectorModel(input({ repos: rows }))

    expect(model.repos?.items.map((item) => item.note)).toEqual([
      "Not approved yet. Run /link status to review it",
      "Folder not found",
      "/x is not a directory.",
    ])
    expect(quietReposModel({ t, repos: rows })?.attention).toBe(true)

    expect(quietReposModel({ t, repos: [repo({})] })?.attention).toBe(false)
  })

  test("the chip counts the repos, singular and plural", () => {
    expect(quietReposModel({ t, repos: [repo({})] })?.label).toBe("+1 repo")
    expect(quietReposModel({ t, repos: [repo({}), repo({ name: "core" }), repo({ name: "crm" })] })?.label).toBe("+3 repos")
    expect(quietReposModel({ t, repos: [repo({})] })?.hint).toContain("/link")
  })

  describe("link and unlink buttons", () => {
    const links = (rest: Partial<QuietLinksInput> = {}): QuietLinksInput => ({ busy: false, onLink: () => {}, onUnlink: () => {}, ...rest })

    test("without handlers the repos stay read-only", () => {
      const model = quietInspectorModel(input({ repos: [repo({})] }))

      expect(model.repos?.link).toBeUndefined()
      expect(model.repos?.items[0]?.unlink).toBeUndefined()
      expect(quietReposModel({ t, repos: [repo({})] })?.link).toBeUndefined()
    })

    test("the section stays with no repos, says so and offers to link one; the chip stays hidden", () => {
      const model = quietInspectorModel(input({}, { links: links() }))

      expect(model.repos?.items).toEqual([])
      expect(model.repos?.empty).toBe("No linked repos")
      expect(model.repos?.link?.label).toBe("Link a repo")
      expect(quietReposModel({ t, repos: [], links: links() })).toBeUndefined()
    })

    test("a section with repos has no empty line", () => {
      expect(quietInspectorModel(input({ repos: [repo({})] }, { links: links() })).repos?.empty).toBeUndefined()
    })

    test("Link a repo and Unlink call the handlers, Unlink with the repo's name and path", () => {
      const calls: unknown[] = []
      const handlers = links({ onLink: () => calls.push("link"), onUnlink: (target) => calls.push(target) })
      const model = quietInspectorModel(input({ repos: [repo({ name: "core", path: "/dev/kittencore" })] }, { links: handlers }))

      model.repos?.link?.onSelect()
      model.repos?.items[0]?.unlink?.onSelect()

      expect(calls).toEqual(["link", { name: "core", path: "/dev/kittencore" }])
      expect(model.repos?.items[0]?.unlink?.label).toBe("Unlink")
      expect(model.repos?.items[0]?.unlink?.description).toBe("Unlink core")
    })

    test("no folder picker leaves out the link button but keeps Unlink", () => {
      const model = quietInspectorModel(input({ repos: [repo({})] }, { links: links({ onLink: undefined }) }))

      expect(model.repos?.link).toBeUndefined()
      expect(model.repos?.items[0]?.unlink).toBeDefined()
    })

    test("a running command and a refusal reach the section and the popover alike", () => {
      const state = links({ busy: true, error: "not approved: run /link trust abc123" })

      expect(quietInspectorModel(input({ repos: [repo({})] }, { links: state })).repos).toMatchObject({ busy: true, error: "not approved: run /link trust abc123" })
      expect(quietReposModel({ t, repos: [repo({})], links: state })).toMatchObject({ busy: true, error: "not approved: run /link trust abc123" })
    })

    test("the popover gets the same buttons", () => {
      const model = quietReposModel({ t, repos: [repo({})], links: links() })

      expect(model?.link?.label).toBe("Link a repo")
      expect(model?.items[0]?.unlink?.label).toBe("Unlink")
    })
  })
})


describe("the Folders section of a session in an environment", () => {
  test("the session's own folder first, marked main, then the extra ones, each with its branch", () => {
    const model = quietInspectorModel(
      input({
        folders: [
          { name: "sota-client", path: "/wt/sota-client", branch: "molly/fix-vpn", main: true },
          { name: "kittencore", path: "/wt/kittencore", branch: "molly/fix-vpn", main: false },
          { name: "sing-box", path: "/dev/sing-box", main: false },
        ],
      }),
    )

    expect(model.folders?.title).toBe("Folders")
    expect(model.folders?.items).toEqual([
      { name: "sota-client", role: "main", branch: "molly/fix-vpn", path: "/wt/sota-client" },
      { name: "kittencore", role: undefined, branch: "molly/fix-vpn", path: "/wt/kittencore" },
      { name: "sing-box", role: undefined, branch: undefined, path: "/dev/sing-box" },
    ])
  })

  test("a session with no extra folders has no such section", () => {
    expect(quietInspectorModel(input({})).folders).toBeUndefined()
    expect(quietInspectorModel(input({ folders: [] })).folders).toBeUndefined()
  })
})
