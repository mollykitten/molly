import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { WorktreesInspect } from "../../../src/plugin/molly/worktrees-inspect"

let base: string
let main: string

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" })

const tree = (name: string, branch?: string) => {
  const dir = path.join(base, name)
  if (branch) git(main, "worktree", "add", "-q", "-b", branch, dir)
  else git(main, "worktree", "add", "-q", "--detach", dir)

  return realpathSync(dir)
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-worktrees-inspect-")))
  main = path.join(base, "main")
  mkdirSync(main)
  git(main, "init", "-q", "-b", "main")
  git(main, "config", "user.email", "t@example.com")
  git(main, "config", "user.name", "T")
  writeFileSync(path.join(main, ".gitignore"), ".env\nnode_modules/\n")
  writeFileSync(path.join(main, "a.txt"), "a")
  git(main, "add", ".")
  git(main, "commit", "-q", "-m", "first")
  main = realpathSync(main)
})

afterAll(() => {
  // The directory was made by this run under a unique name; remove exactly it.
  if (base?.includes("molly-worktrees-inspect-")) rmSync(base, { recursive: true, force: true })
})

const value = (directory: string) => {
  const result = WorktreesInspect.inspect(directory)
  if (!result.ok) throw new Error(result.message)

  return result.value
}

describe("WorktreesInspect.inspect", () => {
  test("a clean worktree on a branch holds nothing", () => {
    expect(value(tree("clean", "molly/clean"))).toEqual({
      branch: "molly/clean",
      ignored: [],
      ignoredCount: 0,
      changed: [],
      changedCount: 0,
      unmerged: 0,
    })
  })

  test("ignored files are listed: removing the worktree would delete them without a word", () => {
    const dir = tree("env", "molly/env")
    writeFileSync(path.join(dir, ".env"), "SECRET=1")
    mkdirSync(path.join(dir, "node_modules"))
    writeFileSync(path.join(dir, "node_modules", "x.js"), "x")

    const found = value(dir)

    expect(found.ignoredCount).toBe(2)
    expect(found.ignored.toSorted()).toEqual([".env", "node_modules/x.js"])
    expect(found.changedCount).toBe(0)
  })

  test("modified and untracked files are changes, not ignored files", () => {
    const dir = tree("dirty", "molly/dirty")
    writeFileSync(path.join(dir, "a.txt"), "changed")
    writeFileSync(path.join(dir, "new file.txt"), "n")

    const found = value(dir)

    expect(found.changed.toSorted()).toEqual(["a.txt", "new file.txt"])
    expect(found.ignoredCount).toBe(0)
  })

  test("a commit that no branch has is counted, on a detached HEAD", () => {
    const dir = tree("detached")
    writeFileSync(path.join(dir, "b.txt"), "b")
    git(dir, "add", ".")
    git(dir, "-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-q", "-m", "only here")

    const found = value(dir)

    expect(found.branch).toBeUndefined()
    expect(found.unmerged).toBe(1)
  })

  test("a commit on the worktree's own branch is not lost by removing the worktree", () => {
    const dir = tree("committed", "molly/committed")
    writeFileSync(path.join(dir, "c.txt"), "c")
    git(dir, "add", ".")
    git(dir, "-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-q", "-m", "on a branch")

    expect(value(dir)).toMatchObject({ branch: "molly/committed", unmerged: 0 })
  })

  test("only a linked worktree is read: not the checkout, not a plain folder, not a missing or relative path", () => {
    const plain = path.join(base, "plain")
    mkdirSync(plain)

    for (const bad of [main, plain, path.join(base, "nope"), "relative/path"]) expect(WorktreesInspect.inspect(bad), bad).toMatchObject({ ok: false })
  })

  test("a long list is cut, and the count is the whole", () => {
    const dir = tree("many", "molly/many")
    for (let index = 0; index < 25; index++) writeFileSync(path.join(dir, `f${index}.txt`), "x")

    const found = value(dir)

    expect(found.changedCount).toBe(25)
    expect(found.changed).toHaveLength(20)
  })
})

describe("WorktreesInspect.parseStatus", () => {
  test("splits ignored from changed, and skips the source of a rename", () => {
    expect(WorktreesInspect.parseStatus("!! .env\0?? x.txt\0 M a.txt\0R  new.txt\0old.txt\0")).toEqual({
      ignored: [".env"],
      changed: ["x.txt", "a.txt", "new.txt"],
    })
  })
})
