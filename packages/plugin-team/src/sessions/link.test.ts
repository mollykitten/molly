import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { SubsessionLink as Link } from "./link.js"
import { SubsessionSettings as Settings } from "./settings.js"
import { SubsessionWorktree as Worktree } from "./worktree.js"

const link: Link.Link = {
  sessionID: "ses_child",
  parentID: "ses_parent",
  name: "auth-fix",
  initiation: "offer",
  context: "fresh",
  worktree: true,
  directory: "/tmp/wt/auth-fix",
  branch: "molly/auth-fix-1a2b",
  created: 1,
}

describe("the link of a sub-session", () => {
  test("it reads back what was marked, for that session only", () => {
    const metadata = Link.mark({ keep: 1 }, link)
    expect(metadata.keep).toBe(1)
    expect(Link.read({ id: "ses_child", metadata })).toEqual(link)
  })

  test("a subagent that inherited the marker is not a sub-session", () => {
    const metadata = Link.mark(undefined, link)
    expect(Link.read({ id: "ses_subagent", metadata })).toBeUndefined()
  })

  test("a damaged marker is no link", () => {
    expect(Link.read({ id: "ses_child", metadata: { [Link.KEY]: { sessionID: "ses_child", parentID: 5 } } })).toBeUndefined()
    expect(Link.read({ id: "ses_child" })).toBeUndefined()
  })

  test("handles are short, plain and unique", () => {
    expect(Link.handle("Fix the Auth Bug!")).toBe("fix-the-auth-bug")
    expect(Link.handle("???", "x")).toBe("x")
    expect(Link.handle("a".repeat(80)).length).toBe(32)
    expect(Link.NAME.test(Link.handle("Anything at all"))).toBe(true)
    expect(Link.unique("a", new Set(["a", "a-2"]))).toBe("a-3")
    expect(Link.unique("b", new Set(["a"]))).toBe("b")
  })
})

describe("settings", () => {
  test("eight at once by default, and the file may change it within bounds", () => {
    expect(Settings.parse("{}").maxRunning).toBe(8)
    expect(Settings.parse('{"maxRunning": 3}').maxRunning).toBe(3)
    expect(Settings.parse('{"maxRunning": 500}').maxRunning).toBe(Settings.HARD_MAX)
    expect(Settings.parse('{"maxRunning": 0}').maxRunning).toBe(8)
    expect(Settings.parse('{"maxRunning": 2.5}').maxRunning).toBe(8)
    expect(Settings.parse("nonsense").maxRunning).toBe(8)
    expect(Settings.load({ MOLLY_HOME: "/nonexistent/molly-home" }).maxRunning).toBe(8)
  })

  test("twenty unattended wakes by default, bounded like the other setting", () => {
    expect(Settings.parse("{}").maxWakes).toBe(20)
    expect(Settings.parse('{"maxWakes": 5, "maxRunning": 2}')).toEqual({ maxRunning: 2, maxWakes: 5 })
    expect(Settings.parse('{"maxWakes": 9999}').maxWakes).toBe(Settings.HARD_WAKES)
    expect(Settings.parse('{"maxWakes": -1}').maxWakes).toBe(20)
  })
})

describe("worktree of a sub-session", () => {
  const api = (git: Effect.Effect<void, unknown>) => {
    const removed: string[] = []
    return {
      removed,
      api: {
        create: () => Effect.succeed({ directory: "/tmp/wt/made" }),
        git: () => git,
        remove: (directory: string) => Effect.sync(() => void removed.push(directory)),
      },
    }
  }

  test("a worktree whose branch could not be made is taken back out", async () => {
    const failing = api(Effect.fail(new Error("branch exists")))
    const outcome = await Effect.runPromise(Worktree.create(failing.api, { projectID: "prj", from: "/repo", name: "x" }).pipe(Effect.flip))
    expect(String(outcome)).toContain("branch exists")
    expect(failing.removed).toEqual(["/tmp/wt/made"])
  })

  test("a worktree with its branch stays", async () => {
    const working = api(Effect.void)
    const made = await Effect.runPromise(Worktree.create(working.api, { projectID: "prj", from: "/repo", name: "x" }))
    expect(made.directory).toBe("/tmp/wt/made")
    expect(made.branch.startsWith("molly/x-")).toBe(true)
    expect(working.removed).toEqual([])
  })

  test("the branch is molly/<handle>-<suffix>", () => {
    expect(Worktree.branchFor("auth-fix", () => "1a2b")).toBe("molly/auth-fix-1a2b")
  })
})
