import { describe, expect, test } from "bun:test"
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
})

describe("worktree of a sub-session", () => {
  test("the branch is molly/<handle>-<suffix>", () => {
    expect(Worktree.branchFor("auth-fix", () => "1a2b")).toBe("molly/auth-fix-1a2b")
  })
})
