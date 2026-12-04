import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { chmodSync } from "node:fs"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { AppProcess } from "@opencode/util/process"
import { Effect } from "effect"
import { WorktreesInspect } from "../../../src/plugin/molly/worktrees-inspect"
import { testEffect } from "../../lib/effect"

// Real git, real child processes: the live clock.
const it = testEffect(LayerNode.compile(AppProcess.node))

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

/** Every worktree these tests make is inside `base`, which stands for the server's worktree folder. */
const inspect = (directory: string, managed: readonly string[] = [base]) =>
  Effect.gen(function* () {
    const proc = yield* AppProcess.Service

    return yield* WorktreesInspect.inspect(proc, directory, managed)
  })

const value = (directory: string) =>
  inspect(directory).pipe(
    Effect.map((result) => {
      if (!result.ok) throw new Error(result.message)

      return result.value
    }),
  )

describe("WorktreesInspect.inspect", () => {
  it.live("a clean worktree on a branch holds nothing", () =>
    Effect.gen(function* () {
      expect(yield* value(tree("clean", "molly/clean"))).toEqual({
        branch: "molly/clean",
        ignored: [],
        ignoredCount: 0,
        changed: [],
        changedCount: 0,
        unmerged: 0,
      })
    }),
  )

  it.live("ignored files are listed: removing the worktree would delete them without a word", () =>
    Effect.gen(function* () {
      const dir = tree("env", "molly/env")
      writeFileSync(path.join(dir, ".env"), "SECRET=1")
      mkdirSync(path.join(dir, "node_modules"))
      writeFileSync(path.join(dir, "node_modules", "x.js"), "x")

      const found = yield* value(dir)

      expect(found.ignoredCount).toBe(2)
      expect(found.ignored.toSorted()).toEqual([".env", "node_modules/x.js"])
      expect(found.changedCount).toBe(0)
    }),
  )

  it.live("modified and untracked files are changes, not ignored files", () =>
    Effect.gen(function* () {
      const dir = tree("dirty", "molly/dirty")
      writeFileSync(path.join(dir, "a.txt"), "changed")
      writeFileSync(path.join(dir, "new file.txt"), "n")

      const found = yield* value(dir)

      expect(found.changed.toSorted()).toEqual(["a.txt", "new file.txt"])
      expect(found.ignoredCount).toBe(0)
    }),
  )

  it.live("a commit that no branch has is counted, on a detached HEAD", () =>
    Effect.gen(function* () {
      const dir = tree("detached")
      writeFileSync(path.join(dir, "b.txt"), "b")
      git(dir, "add", ".")
      git(dir, "-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-q", "-m", "only here")

      const found = yield* value(dir)

      expect(found.branch).toBeUndefined()
      expect(found.unmerged).toBe(1)
    }),
  )

  it.live("a commit on the worktree's own branch is not lost by removing the worktree", () =>
    Effect.gen(function* () {
      const dir = tree("committed", "molly/committed")
      writeFileSync(path.join(dir, "c.txt"), "c")
      git(dir, "add", ".")
      git(dir, "-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-q", "-m", "on a branch")

      expect(yield* value(dir)).toMatchObject({ branch: "molly/committed", unmerged: 0 })
    }),
  )

  it.live("only a linked worktree is read: not the checkout, not a plain folder, not a missing or relative path", () =>
    Effect.gen(function* () {
      const plain = path.join(base, "plain")
      mkdirSync(plain)

      for (const bad of [main, plain, path.join(base, "nope"), "relative/path"]) expect(yield* inspect(bad), bad).toMatchObject({ ok: false })
    }),
  )

  it.live("only a worktree the server made is read: one outside its worktree folder is refused, even when git calls it linked", () =>
    Effect.gen(function* () {
      const dir = tree("elsewhere", "molly/elsewhere")
      const other = path.join(base, "not-the-managed-root")
      mkdirSync(other)

      const refused = yield* inspect(dir, [other])
      expect(refused).toMatchObject({ ok: false })
      expect(refused.ok ? "" : refused.message).toMatch(/not a worktree molly made/)
      // The folder itself is not "inside" it, and a folder beside it with the same prefix is not either.
      expect(yield* inspect(dir, [dir])).toMatchObject({ ok: false })
      expect(yield* inspect(dir, [`${dir}-x`])).toMatchObject({ ok: false })
      expect(yield* inspect(dir, [base])).toMatchObject({ ok: true })
    }),
  )

  it.live("commits git could not count are `null`, not zero, so the window keeps the worktree", () =>
    Effect.gen(function* () {
      const dir = tree("uncountable", "molly/uncountable")
      writeFileSync(path.join(dir, "d.txt"), "d")
      git(dir, "add", ".")
      git(dir, "-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-q", "-m", "x")

      // A `git` that fails only for the count; the other calls reach the real one.
      const bin = mkdtempSync(path.join(os.tmpdir(), "molly-fake-git-"))
      writeFileSync(path.join(bin, "git"), '#!/bin/sh\ncase "$1" in rev-list) echo "boom" >&2; exit 128;; esac\nexec /usr/bin/git "$@"\n')
      chmodSync(path.join(bin, "git"), 0o755)
      const previous = process.env.PATH
      process.env.PATH = `${bin}:${previous}`

      try {
        const found = yield* value(dir)
        expect(found.unmerged).toBeNull()
        expect(found.branch).toBe("molly/uncountable")
      } finally {
        process.env.PATH = previous
        rmSync(bin, { recursive: true, force: true })
      }
    }),
  )

  it.live("a long list is cut, and the count is the whole", () =>
    Effect.gen(function* () {
      const dir = tree("many", "molly/many")
      for (let index = 0; index < 25; index++) writeFileSync(path.join(dir, `f${index}.txt`), "x")

      const found = yield* value(dir)

      expect(found.changedCount).toBe(25)
      expect(found.changed).toHaveLength(20)
    }),
  )

  it.live("the git calls do not block the event loop: a timer keeps firing while they run", () =>
    Effect.gen(function* () {
      const dir = tree("busy", "molly/busy")
      for (let index = 0; index < 300; index++) writeFileSync(path.join(dir, `f${index}.txt`), "x")

      let ticks = 0
      const timer = setInterval(() => ticks++, 2)
      yield* value(dir)
      clearInterval(timer)

      expect(ticks).toBeGreaterThan(0)
    }),
  )
})

describe("WorktreesInspect.parseStatus", () => {
  test("splits ignored from changed, and skips the source of a rename", () => {
    expect(WorktreesInspect.parseStatus("!! .env\0?? x.txt\0 M a.txt\0R  new.txt\0old.txt\0")).toEqual({
      ignored: [".env"],
      changed: ["x.txt", "a.txt", "new.txt"],
    })
  })
})
