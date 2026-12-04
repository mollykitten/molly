import { describe, expect, test } from "bun:test"
import {
  branchFromTask,
  checkBranchName,
  directoryLabel,
  directoryName,
  newBranchOf,
  createdWorktrees,
  insideDirectory,
  removableWorktree,
  sessionPlace,
  removalOutcome,
  uniqueName,
  worktreeVerdict,
  WORKTREES_KEY,
} from "./plan"

describe("branchFromTask", () => {
  test("takes the first words of the first line", () => {
    expect(branchFromTask("Fix the VPN timeout on reconnect, it drops after 30 seconds")).toBe("fix-vpn-timeout-on-reconnect-it")
  })

  test("skips blank lines and filler words", () => {
    expect(branchFromTask("\n\nPlease add a retry to the sync job")).toBe("add-retry-sync-job")
  })

  test("keeps only letters and digits, and folds accents", () => {
    expect(branchFromTask("Résumé export: PDF/A (v2)!")).toBe("resume-export-pdf-v2")
  })

  test("falls back to task when nothing usable is left", () => {
    expect(branchFromTask("")).toBe("task")
    expect(branchFromTask("   ")).toBe("task")
    expect(branchFromTask("Почини туннель")).toBe("task")
    expect(branchFromTask("!!!")).toBe("task")
  })

  test("keeps filler when it is all there is", () => {
    expect(branchFromTask("please")).toBe("please")
  })

  test("is short and never ends in a hyphen", () => {
    const name = branchFromTask("implementation-of-the-extraordinarily-long-feature-name-that-keeps-going-and-going")

    expect(name.length).toBeLessThanOrEqual(40)
    expect(name.endsWith("-")).toBe(false)
    expect(checkBranchName(name).ok).toBe(true)
  })

  test("always yields a valid ref", () => {
    for (const text of ["--force", "../etc", "a..b", "x.lock", "HEAD", "@", "feat/foo"]) {
      expect(checkBranchName(branchFromTask(text)).ok).toBe(true)
    }
  })
})

describe("checkBranchName", () => {
  test("accepts ordinary names, with slashes and dots inside", () => {
    expect(checkBranchName("feat/vpn-timeout")).toEqual({ ok: true, name: "feat/vpn-timeout" })
    expect(checkBranchName("  release-1.2  ")).toEqual({ ok: true, name: "release-1.2" })
  })

  test.each([
    ["", "empty"],
    ["two words", "space"],
    ["-x", "start"],
    [".hidden", "start"],
    ["/abs", "start"],
    ["trail/", "end"],
    ["x.lock", "end"],
    ["a/b.lock/c", "end"],
    ["a..b", "dots"],
    ["a@{1}", "dots"],
    ["a//b", "slashes"],
    ["a~1", "characters"],
    ["a:b", "characters"],
    ["a\\b", "characters"],
    ["HEAD", "reserved"],
  ] as const)("refuses %j as %s", (name, reason) => {
    expect(checkBranchName(name)).toEqual({ ok: false, reason })
  })
})

describe("newBranchOf", () => {
  test("a typed valid name is kept as typed", () => {
    expect(newBranchOf(" feat/x ", "Fix the VPN")).toEqual({ name: "feat/x", auto: false })
  })

  test("no name, a blank name or an invalid name falls back to the task", () => {
    expect(newBranchOf(undefined, "Fix the VPN timeout")).toEqual({ name: "fix-vpn-timeout", auto: true })
    expect(newBranchOf("  ", "Fix the VPN timeout")).toEqual({ name: "fix-vpn-timeout", auto: true })
    expect(newBranchOf("two words", "Fix the VPN timeout")).toEqual({ name: "fix-vpn-timeout", auto: true })
  })
})

describe("uniqueName", () => {
  test("keeps a free name", () => {
    expect(uniqueName("fix-vpn", ["main", "dev"])).toBe("fix-vpn")
  })

  test("numbers a taken name from 2", () => {
    expect(uniqueName("fix-vpn", ["fix-vpn"])).toBe("fix-vpn-2")
    expect(uniqueName("fix-vpn", ["fix-vpn", "fix-vpn-2", "fix-vpn-3"])).toBe("fix-vpn-4")
  })
})

describe("directoryName and directoryLabel", () => {
  test("a slash in the branch does not nest the directory", () => {
    expect(directoryName("feat/vpn/timeout")).toBe("feat-vpn-timeout")
  })

  test("the label is the last segment", () => {
    expect(directoryLabel("/data/worktree/abc123/fix-vpn")).toBe("fix-vpn")
    expect(directoryLabel("/data/worktree/abc123/fix-vpn/")).toBe("fix-vpn")
    expect(directoryLabel("C:\\work\\tree")).toBe("tree")
  })
})

describe("sessionPlace", () => {
  test("names the worktree, and nothing for the project's own checkout", () => {
    expect(sessionPlace({ directory: "/data/wt/abc/fix-vpn", root: "/dev/app" })).toBe("fix-vpn")
    expect(sessionPlace({ directory: "/dev/app", root: "/dev/app" })).toBeUndefined()
    expect(sessionPlace({ directory: "/dev/app/", root: "/dev/app" })).toBeUndefined()
    expect(sessionPlace({ directory: "/dev/app", root: undefined })).toBeUndefined()
  })
})

describe("removableWorktree", () => {
  const root = "/dev/app"
  const tree = "/data/worktree/abc/fix-vpn"
  const worktrees = [{ directory: root }, { directory: tree, strategy: "git" }]

  test("offers a managed worktree nobody else uses", () => {
    expect(removableWorktree({ directory: tree, root, worktrees, others: [] })).toBe(true)
    expect(removableWorktree({ directory: tree, root, worktrees, others: ["/dev/app", "/data/worktree/abc/other"] })).toBe(true)
  })

  test("never offers the project's own checkout", () => {
    expect(removableWorktree({ directory: root, root, worktrees, others: [] })).toBe(false)
    expect(removableWorktree({ directory: "/dev/app/", root, worktrees, others: [] })).toBe(false)
  })

  test("never offers a worktree another live session still uses", () => {
    expect(removableWorktree({ directory: tree, root, worktrees, others: [tree] })).toBe(false)
  })

  test("never offers a directory the server does not manage", () => {
    expect(removableWorktree({ directory: "/somewhere/else", root, worktrees, others: [] })).toBe(false)
    expect(removableWorktree({ directory: tree, root, worktrees: [{ directory: tree }], others: [] })).toBe(false)
  })
})

describe("removalOutcome", () => {
  test("forceRequired means uncommitted work", () => {
    expect(removalOutcome({ data: { message: "nope", forceRequired: true } })).toEqual({ type: "dirty", message: "nope" })
  })

  test("only forceRequired means uncommitted work: the wording of a message is not read", () => {
    const message = "fatal: '/x' contains modified or untracked files, use --force to delete it"

    expect(removalOutcome(new Error(message))).toEqual({ type: "failed", message })
  })

  test("anything else is a plain failure", () => {
    expect(removalOutcome(new Error("disk on fire"))).toEqual({ type: "failed", message: "disk on fire" })
    expect(removalOutcome({ data: { message: "bad" } })).toEqual({ type: "failed", message: "bad" })
  })
})

describe("createdWorktrees", () => {
  test("the worktrees a session recorded, with their branch", () => {
    expect(createdWorktrees({ [WORKTREES_KEY]: [{ directory: "/wt/a", branch: "molly/a" }, { directory: "/wt/b" }] })).toEqual([
      { directory: "/wt/a", branch: "molly/a" },
      { directory: "/wt/b" },
    ])
  })

  test("nothing for a session that recorded none, and nothing from a malformed record", () => {
    expect(createdWorktrees(undefined)).toEqual([])
    expect(createdWorktrees({})).toEqual([])
    expect(createdWorktrees({ [WORKTREES_KEY]: "/wt/a" })).toEqual([])
    expect(createdWorktrees({ [WORKTREES_KEY]: [null, 3, { directory: "" }, { directory: 4 }, { branch: "x" }] })).toEqual([])
  })
})

describe("insideDirectory", () => {
  test("the folder itself and what is inside it, not a lookalike or a parent", () => {
    expect(insideDirectory("/wt/a", "/wt/a")).toBe(true)
    expect(insideDirectory("/wt/a/", "/wt/a")).toBe(true)
    expect(insideDirectory("/wt/a/packages/app", "/wt/a")).toBe(true)
    expect(insideDirectory("/wt/a-old", "/wt/a")).toBe(false)
    expect(insideDirectory("/wt", "/wt/a")).toBe(false)
    expect(insideDirectory("C:\\wt\\a\\sub", "C:\\wt\\a")).toBe(true)
  })

  test("a live session in a folder inside the worktree keeps it from being offered", () => {
    const worktrees = [{ directory: "/dev/app" }, { directory: "/wt/a", strategy: "git" }]

    expect(removableWorktree({ directory: "/wt/a", root: "/dev/app", worktrees, others: ["/wt/a/packages/app"] })).toBe(false)
    expect(removableWorktree({ directory: "/wt/a", root: "/dev/app", worktrees, others: ["/wt/a-old"] })).toBe(true)
  })
})

describe("worktreeVerdict", () => {
  const clean = { branch: "molly/a", ignored: [], ignoredCount: 0, unmerged: 0 }

  test("a worktree on its own branch holding nothing git ignores and no lone commit may be removed", () => {
    expect(worktreeVerdict(clean, "molly/a")).toEqual({ removable: true })
    expect(worktreeVerdict(clean, undefined)).toEqual({ removable: true })
  })

  test("ignored files are why not, and the first few are named", () => {
    expect(worktreeVerdict({ ...clean, ignored: [".env", "node_modules/a.js", "x.db", "y.db"], ignoredCount: 4 }, "molly/a")).toEqual({
      removable: false,
      reasons: [{ type: "ignored", names: [".env", "node_modules/a.js", "x.db"], count: 4 }],
    })
  })

  test("a detached HEAD, or another branch than the one it was made on, is why not", () => {
    expect(worktreeVerdict({ ...clean, branch: undefined }, "molly/a")).toEqual({ removable: false, reasons: [{ type: "branch", expected: "molly/a", actual: undefined }] })
    expect(worktreeVerdict({ ...clean, branch: "other" }, "molly/a")).toEqual({ removable: false, reasons: [{ type: "branch", expected: "molly/a", actual: "other" }] })
  })

  test("a commit no branch has is why not, and every reason is given", () => {
    expect(worktreeVerdict({ branch: undefined, ignored: [".env"], ignoredCount: 1, unmerged: 2 }, "molly/a")).toEqual({
      removable: false,
      reasons: [{ type: "branch", expected: "molly/a", actual: undefined }, { type: "ignored", names: [".env"], count: 1 }, { type: "unmerged", count: 2 }],
    })
  })
})
