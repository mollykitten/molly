import { describe, expect, test } from "bun:test"
import { branchFor, planStart, startEnvironment, StartError, undoStart, type StartDeps } from "./start"

const environment = (extra: Partial<{ worktree: boolean; branch: string }> = {}) => ({
  target: {
    kind: "local" as const,
    cwd: "/dev/sota-client",
    additionalFolders: ["/dev/kittencore", "/dev/sing-box"],
    folderSettings: { "/dev/kittencore": { worktree: true, branch: "main" } },
  },
  settings: { worktree: true, branch: "dev", ...extra },
})

describe("planStart", () => {
  test("main folder first, then each additional folder with its own worktree and base", () => {
    expect(planStart(environment(), "Fix the VPN timeout").folders).toEqual([
      { path: "/dev/sota-client", main: true, worktree: true, base: "dev" },
      { path: "/dev/kittencore", main: false, worktree: true, base: "main" },
      { path: "/dev/sing-box", main: false, worktree: false, base: undefined },
    ])
  })

  test("the slug is the typed name, else the task's", () => {
    expect(planStart(environment(), "Fix the VPN timeout").slug).toBe("fix-vpn-timeout")
    expect(planStart(environment(), "Fix the VPN timeout", " feat-x ").slug).toBe("feat-x")
    expect(planStart(environment(), "Fix the VPN timeout", "  ").slug).toBe("fix-vpn-timeout")
  })

  test("a main folder without a worktree stays as it is, and an empty branch means the current one", () => {
    const plan = planStart(environment({ worktree: false, branch: "" }), "x")
    expect(plan.folders[0]).toEqual({ path: "/dev/sota-client", main: true, worktree: false, base: undefined })
  })
})

describe("branchFor", () => {
  test("prefix and slug, numbered while any repository has the name", () => {
    expect(branchFor("molly", "fix-vpn", [])).toBe("molly/fix-vpn")
    expect(branchFor("molly", "fix-vpn", ["molly/fix-vpn", "molly/fix-vpn-2"])).toBe("molly/fix-vpn-3")
    expect(branchFor("", "fix-vpn", ["fix-vpn"])).toBe("fix-vpn-2")
  })
})

function fake(options: { fail?: string; failRemove?: string; failBind?: boolean; taken?: Record<string, string[]> } = {}) {
  const calls: string[] = []
  const deps: StartDeps = {
    branches: async (path) => options.taken?.[path] ?? [],
    create: async ({ path, base, branch, name }) => {
      calls.push(`create ${path} from ${base ?? "HEAD"} as ${branch} in ${name}`)
      if (options.fail === path) throw new Error("git said no")

      return { directory: `/wt/${name}@${path.split("/").at(-1)}`, projectID: `prj:${path}` }
    },
    remove: async ({ directory }) => {
      calls.push(`remove ${directory}`)
      if (options.failRemove && directory.includes(options.failRemove)) throw new Error("busy")
    },
    bind: async (folders) => {
      calls.push(`bind ${folders.join(",")}`)
      if (options.failBind) throw new Error("not allowed")
    },
  }

  return { calls, deps }
}

describe("startEnvironment", () => {
  test("makes a worktree in every repository that has one, with the same branch, and binds the extra folders", async () => {
    const { calls, deps } = fake()
    const started = await startEnvironment({ plan: planStart(environment(), "Fix the VPN timeout"), prefix: "molly", deps })

    expect(calls).toEqual([
      "create /dev/sota-client from dev as molly/fix-vpn-timeout in molly-fix-vpn-timeout",
      "create /dev/kittencore from main as molly/fix-vpn-timeout in molly-fix-vpn-timeout",
      "bind /wt/molly-fix-vpn-timeout@kittencore,/dev/sing-box",
    ])
    expect(started.directory).toBe("/wt/molly-fix-vpn-timeout@sota-client")
    expect(started.branch).toBe("molly/fix-vpn-timeout")
    expect(started.folders.map((folder) => [folder.path, folder.directory, folder.worktree])).toEqual([
      ["/dev/sota-client", "/wt/molly-fix-vpn-timeout@sota-client", true],
      ["/dev/kittencore", "/wt/molly-fix-vpn-timeout@kittencore", true],
      ["/dev/sing-box", "/dev/sing-box", false],
    ])
  })

  test("the name is free in every repository before the first worktree is made", async () => {
    const { calls, deps } = fake({ taken: { "/dev/kittencore": ["molly/fix-vpn-timeout"], "/dev/sota-client": ["molly/fix-vpn-timeout-2"] } })
    const started = await startEnvironment({ plan: planStart(environment(), "Fix the VPN timeout"), prefix: "molly", deps })

    expect(started.branch).toBe("molly/fix-vpn-timeout-3")
    expect(calls.filter((line) => line.startsWith("create")).every((line) => line.includes("molly/fix-vpn-timeout-3"))).toBe(true)
  })

  test("with no worktree anywhere nothing is made, and the folders are bound as they are", async () => {
    const { calls, deps } = fake()
    const plain = {
      target: { kind: "local" as const, cwd: "/dev/a", additionalFolders: ["/dev/b"], folderSettings: {} },
      settings: { worktree: false },
    }
    const started = await startEnvironment({ plan: planStart(plain, "x"), prefix: "molly", deps })

    expect(calls).toEqual(["bind /dev/b"])
    expect(started).toMatchObject({ directory: "/dev/a", branch: undefined })
  })

  test("with no extra folder nothing is bound", async () => {
    const { calls, deps } = fake()
    await startEnvironment({
      plan: planStart({ target: { kind: "local", cwd: "/dev/a", additionalFolders: [], folderSettings: {} }, settings: { worktree: true } }, "x"),
      prefix: "molly",
      deps,
    })

    expect(calls.some((line) => line.startsWith("bind"))).toBe(false)
  })

  test("a failure takes back the worktrees already made, newest first, and names the folder", async () => {
    const { calls, deps } = fake({ fail: "/dev/kittencore" })
    const error = await startEnvironment({ plan: planStart(environment(), "Fix"), prefix: "molly", deps }).catch((failure) => failure)

    expect(error).toBeInstanceOf(StartError)
    expect(error.message).toContain("/dev/kittencore")
    expect(error.message).toContain("git said no")
    expect(error.left).toEqual([])
    expect(calls).toEqual([
      "create /dev/sota-client from dev as molly/fix in molly-fix",
      "create /dev/kittencore from main as molly/fix in molly-fix",
      "remove /wt/molly-fix@sota-client",
    ])
  })

  test("a worktree that cannot be taken back is named, not hidden", async () => {
    const { deps } = fake({ fail: "/dev/kittencore", failRemove: "sota-client" })
    const error = await startEnvironment({ plan: planStart(environment(), "Fix"), prefix: "molly", deps }).catch((failure) => failure)

    expect(error.left).toEqual(["/wt/molly-fix@sota-client"])
    expect(error.message).toContain("could not be removed")
  })

  test("a refused binding takes every worktree back", async () => {
    const { calls, deps } = fake({ failBind: true })
    const error = await startEnvironment({ plan: planStart(environment(), "Fix"), prefix: "molly", deps }).catch((failure) => failure)

    expect(error.message).toContain("not allowed")
    expect(calls.filter((line) => line.startsWith("remove"))).toEqual(["remove /wt/molly-fix@kittencore", "remove /wt/molly-fix@sota-client"])
  })
})

describe("undoStart", () => {
  test("takes the worktrees back, newest first, and empties the binding", async () => {
    const { calls, deps } = fake()
    const started = await startEnvironment({ plan: planStart(environment(), "Fix"), prefix: "molly", deps })
    calls.length = 0

    expect(await undoStart({ started, deps })).toEqual([])
    expect(calls).toEqual(["remove /wt/molly-fix@kittencore", "remove /wt/molly-fix@sota-client", "bind "])
  })

  test("what cannot be taken back is named, and the binding is still emptied", async () => {
    const { calls, deps } = fake({ failRemove: "kittencore" })
    const started = await startEnvironment({ plan: planStart(environment(), "Fix"), prefix: "molly", deps })
    calls.length = 0

    expect(await undoStart({ started, deps })).toEqual(["/wt/molly-fix@kittencore"])
    expect(calls.at(-1)).toBe("bind ")
  })

  test("a start that made no worktree only empties the binding", async () => {
    const { calls, deps } = fake()
    const plain = { target: { kind: "local" as const, cwd: "/dev/a", additionalFolders: ["/dev/b"], folderSettings: {} }, settings: { worktree: false } }
    const started = await startEnvironment({ plan: planStart(plain, "x"), prefix: "molly", deps })
    calls.length = 0

    expect(await undoStart({ started, deps })).toEqual([])
    expect(calls).toEqual(["bind "])
  })
})
