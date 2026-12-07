import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdtempSync, realpathSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { SubsessionEnvironment as Environment } from "./environment.js"
import { SubsessionLink as Link } from "./link.js"

/** A host and a worktree API that only write down what they were asked, so the rules run with no disk and no git. */
function setup(input: { folders?: readonly string[]; projects?: Record<string, string>; failOn?: string; refuseBind?: string; dieOn?: "mode" | "inherit"; registryDown?: string } = {}) {
  const calls: string[] = []
  const bound = new Map<string, readonly string[]>()
  const removed: string[] = []
  const made: string[] = []
  const host: Environment.Host = {
    folders: () => Effect.succeed(input.folders ?? []),
    project: (directory) => (directory === input.registryDown ? Effect.fail("registry busy") : Effect.succeed(input.projects?.[directory])),
    bind: (sessionID, folders) =>
      input.refuseBind
        ? Effect.fail(input.refuseBind)
        : Effect.sync(() => {
            calls.push(`bind ${sessionID}`)
            bound.set(sessionID, folders)
          }),
    family: (value) => Effect.sync(() => void calls.push(`family ${value.sessionID} <- ${value.parentID}${value.keepOut ? " keepOut" : ""}`)),
    mode: (sessionID, mode) => (input.dieOn === "mode" ? Effect.die("disk full") : Effect.sync(() => void calls.push(`mode ${sessionID} ${mode}`))),
    inherit: (value) => (input.dieOn === "inherit" ? Effect.die("disk full") : Effect.sync(() => void calls.push(`inherit ${value.child} <- ${value.parent}`))),
    release: (value) => Effect.sync(() => void calls.push(`release ${value.sessionID}`)),
  }
  const worktrees: Environment.Worktrees = (projectID) => ({
    create: (value) =>
      value.from === input.failOn
        ? Effect.fail(new Error("boom"))
        : Effect.sync(() => {
            const directory = `/data/worktree/${projectID}/${value.name}-${made.length}`
            made.push(directory)
            return { directory }
          }),
    git: () => Effect.void,
    remove: (directory) => Effect.sync(() => void removed.push(directory)),
  })
  const run = (more: Partial<Parameters<typeof Environment.prepare>[0]> = {}) =>
    Environment.prepare({
      host,
      worktrees,
      parent: { id: "ses_parent", directory: "/work/app", projectID: "prj_app" },
      sessionID: "ses_child",
      name: "fix",
      directory: "/data/worktree/prj_app/fix",
      branch: "molly/fix-aaaa",
      shared: false,
      ...more,
    })
  const prepare = (more: Partial<Parameters<typeof Environment.prepare>[0]> = {}) => Effect.runPromise(Effect.result(run(more)))
  // A defect is not a failure: `result` rethrows it, `exit` keeps it.
  const attempt = (more: Partial<Parameters<typeof Environment.prepare>[0]> = {}) => Effect.runPromise(Effect.exit(run(more)))
  return { calls, bound, removed, made, prepare, attempt }
}

describe("a sub-session's own copy of the parent's environment", () => {
  test("each extra folder gets a worktree of its own from that folder, and only those are bound", async () => {
    const t = setup({ folders: ["/data/worktree/prj_lib/p", "/data/worktree/prj_docs/p"], projects: { "/data/worktree/prj_lib/p": "prj_lib", "/data/worktree/prj_docs/p": "prj_docs" } })
    const result = await t.prepare()
    if (result._tag !== "Success") throw new Error("expected success")
    const { folders, made, plan } = result.success
    expect(plan).toBe(false)
    expect(folders.map((folder) => folder.origin)).toEqual(["/data/worktree/prj_lib/p", "/data/worktree/prj_docs/p"])
    expect(folders.every((folder) => folder.own)).toBe(true)
    // The same branch name as the main worktree, in a repository that has none of it yet.
    expect(folders.map((folder) => folder.branch)).toEqual(["molly/fix-aaaa", "molly/fix-aaaa"])
    // What is bound is the child's own worktrees, never the parent's folders.
    expect(t.bound.get("ses_child")).toEqual(folders.map((folder) => folder.directory))
    for (const folder of folders) expect(t.bound.get("ses_child")).not.toContain(folder.origin)
    expect(made).toHaveLength(2)
    expect(t.calls).toContain("inherit /data/worktree/prj_app/fix <- /work/app")
  })

  test("a folder that is not in a git repository is not given, and the reason is kept", async () => {
    const t = setup({ folders: ["/data/worktree/prj_lib/p", "/notes"], projects: { "/data/worktree/prj_lib/p": "prj_lib" } })
    const result = await t.prepare()
    if (result._tag !== "Success") throw new Error("expected success")
    expect(result.success.folders.map((folder) => folder.origin)).toEqual(["/data/worktree/prj_lib/p"])
    expect(result.success.skipped).toEqual([{ directory: "/notes", reason: Environment.NOT_GIT }])
    expect(t.bound.get("ses_child")).not.toContain("/notes")
  })

  test("two folders of one repository do not both get the main branch name", async () => {
    const t = setup({ folders: ["/a", "/b"], projects: { "/a": "prj_lib", "/b": "prj_lib" } })
    const result = await t.prepare()
    if (result._tag !== "Success") throw new Error("expected success")
    const [first, second] = result.success.folders
    expect(first?.branch).toBe("molly/fix-aaaa")
    expect(second?.branch).not.toBe("molly/fix-aaaa")
  })

  test("a worktree that fails takes back the ones already made, and leaves no binding, mode or links", async () => {
    const t = setup({ folders: ["/a", "/b"], projects: { "/a": "prj_a", "/b": "prj_b" }, failOn: "/b" })
    const result = await t.prepare()
    expect(result._tag).toBe("Failure")
    if (result._tag === "Failure") expect(result.failure).toContain("/b")
    expect(t.made).toHaveLength(1)
    expect(t.removed).toEqual(t.made)
    expect(t.bound.size).toBe(0)
    expect(t.calls).toContain("release ses_child")
  })

  test("a binding the sandbox refuses takes every worktree back", async () => {
    const t = setup({ folders: ["/a"], projects: { "/a": "prj_a" }, refuseBind: "is a closed place" })
    const result = await t.attempt()
    expect(result._tag).toBe("Failure")
    expect(t.removed).toEqual(t.made)
    expect(t.made).toHaveLength(1)
  })

  test("a registry that cannot be asked fails the start: the folder is not passed off as no repository", async () => {
    const t = setup({ folders: ["/a", "/b"], projects: { "/a": "prj_a", "/b": "prj_b" }, registryDown: "/b" })
    const result = await t.prepare()
    expect(result._tag).toBe("Failure")
    if (result._tag === "Failure") expect(String(result.failure)).toContain("registry busy")
    expect(t.removed).toEqual(t.made)
  })

  test("the main branch name is not used in a repository that already has a branch of that name", async () => {
    const repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sub-branch-")))
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-C", repo, ...args])
    git("init", "-q", "-b", "main")
    git("commit", "--allow-empty", "-qm", "init")
    git("branch", "molly/fix-aaaa")
    const t = setup({ folders: [repo], projects: { [repo]: "prj_lib" } })
    const result = await t.prepare()
    if (result._tag !== "Success") throw new Error("expected success")
    expect(result.success.folders[0]?.branch).not.toBe("molly/fix-aaaa")
    expect(result.success.folders[0]?.branch).toMatch(/^molly\/fix-/)
  })

  test("the family is recorded for both kinds, and only an own copy keeps the parent's folders out", async () => {
    const own = setup({ folders: ["/a"], projects: { "/a": "prj_a" } })
    await own.prepare()
    expect(own.calls).toContain("family ses_child <- ses_parent keepOut")
    const shared = setup({ folders: ["/a"] })
    await shared.prepare({ shared: true })
    expect(shared.calls).toContain("family ses_child <- ses_parent")
  })

  test("a defect after the worktrees were made (a file that cannot be written) takes them back all the same", async () => {
    const t = setup({ folders: ["/data/worktree/prj_lib/p"], projects: { "/data/worktree/prj_lib/p": "prj_lib" }, dieOn: "inherit" })
    const result = await t.attempt()
    expect(result._tag).toBe("Failure")
    expect(t.removed).toEqual(t.made)
    expect(t.calls).toContain("release ses_child")
  })

  test("with no extra folders nothing is bound, and the links still follow the main worktree", async () => {
    const t = setup()
    const result = await t.prepare()
    if (result._tag !== "Success") throw new Error("expected success")
    expect(result.success.folders).toEqual([])
    expect(t.bound.size).toBe(0)
    expect(t.calls).toEqual(["family ses_child <- ses_parent keepOut", "inherit /data/worktree/prj_app/fix <- /work/app"])
  })
})

describe("a sub-session that shares the parent's folders", () => {
  test("it works in the parent's folders and starts in Plan mode", async () => {
    const t = setup({ folders: ["/data/worktree/prj_lib/p"] })
    const result = await t.prepare({ shared: true, directory: "/work/app" })
    if (result._tag !== "Success") throw new Error("expected success")
    expect(result.success.plan).toBe(true)
    expect(result.success.made).toEqual([])
    expect(result.success.folders).toEqual([{ origin: "/data/worktree/prj_lib/p", directory: "/data/worktree/prj_lib/p", own: false }])
    expect(t.calls).toEqual(["bind ses_child", "mode ses_child plan", "family ses_child <- ses_parent"])
    expect(t.made).toEqual([])
  })

  test("a defect while binding a shared session leaves no binding file behind", async () => {
    const t = setup({ folders: ["/data/worktree/prj_lib/p"], dieOn: "mode" })
    const result = await t.attempt({ shared: true })
    expect(result._tag).toBe("Failure")
    expect(t.calls).toContain("release ses_child")
  })

  test("a shared session in no environment is still Plan mode, so it cannot change the parent's folder", async () => {
    const t = setup()
    const result = await t.prepare({ shared: true, directory: "/work/app" })
    if (result._tag !== "Success") throw new Error("expected success")
    expect(result.success.plan).toBe(true)
    expect(t.calls).toEqual(["mode ses_child plan", "family ses_child <- ses_parent"])
  })
})

describe("what the brain and the window are told", () => {
  test("it names own worktrees, a shared Plan mode and what was left out", () => {
    const own = Environment.describe({ folders: [{ origin: "/lib", directory: "/wt/lib", branch: "molly/x", own: true }], skipped: [{ directory: "/notes", reason: Environment.NOT_GIT }] }, false)
    expect(own.join(" ")).toContain("/lib -> /wt/lib on molly/x")
    expect(own.join(" ")).toContain("Not given: /notes")
    const shared = Environment.describe({ folders: [{ origin: "/lib", directory: "/lib", own: false }], skipped: [] }, true)
    expect(shared.join(" ")).toContain("Plan mode")
    expect(Environment.describe(undefined, false)).toEqual([])
  })

  test("the link keeps the environment for display and reads it back; a damaged one is dropped", () => {
    const link: Link.Link = {
      sessionID: "ses_child",
      parentID: "ses_parent",
      name: "fix",
      initiation: "offer",
      context: "fresh",
      worktree: true,
      directory: "/wt/app",
      environment: { name: "Backend", folders: [{ origin: "/lib", directory: "/wt/lib", branch: "molly/x", own: true }], skipped: [{ directory: "/notes", reason: "x" }] },
      created: 1,
    }
    expect(Link.read({ id: "ses_child", metadata: Link.mark(undefined, link) })).toEqual(link)
    const damaged = { ...link, environment: { folders: "no", skipped: [] } }
    expect(Link.read({ id: "ses_child", metadata: { [Link.KEY]: damaged } })?.environment).toBeUndefined()
    expect(Link.environmentName({ id: "e", name: "Backend" })).toBe("Backend")
    expect(Link.environmentName({ name: 3 })).toBeUndefined()
  })
})
