import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { createSnapshot } from "../src/snapshot"
import { cleanup, git, makeRepo, makeTask, tmp, write } from "./helpers"

afterAll(cleanup)

describe("createSnapshot", () => {
  test("exports the base commit without history and leaves the original repository untouched", async () => {
    const { repo, base, fix } = makeRepo()
    const before = git(repo, "status", "--porcelain=v2", "--branch")
    const dir = tmp()
    await createSnapshot(makeTask({ repo, base, fix }), dir)

    expect(readFileSync(join(dir, "calc.sh"), "utf8")).toBe("echo 1\n")
    expect(existsSync(join(dir, "check.sh"))).toBe(false) // the fix is not visible
    expect(git(dir, "rev-list", "--all", "--count")).toBe("1") // no history to look the fix up in
    expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1)
    expect(git(repo, "status", "--porcelain=v2", "--branch")).toBe(before)
  })

  test("a snapshot at the fix revision contains the fix", async () => {
    const { repo, base, fix } = makeRepo()
    const dir = tmp()
    await createSnapshot(makeTask({ repo, base, fix }), dir, fix)
    expect(readFileSync(join(dir, "calc.sh"), "utf8")).toBe("echo 2\n")
  })

  test("submodules are exported at the commit pinned by the revision", async () => {
    const sub = tmp("bench-sub-")
    git(sub, "init", "-q")
    write(sub, "lib.txt", "v1\n")
    git(sub, "add", "-A")
    git(sub, "commit", "-q", "-m", "v1")
    const pinned = git(sub, "rev-parse", "HEAD")
    write(sub, "lib.txt", "v2\n")
    git(sub, "commit", "-qam", "v2")

    const repo = tmp("bench-parent-")
    git(repo, "init", "-q")
    write(repo, "app.txt", "app\n")
    git(repo, "add", "-A")
    git(repo, "update-index", "--add", "--cacheinfo", `160000,${pinned},vendor/lib`)
    git(repo, "commit", "-q", "-m", "pin")
    const rev = git(repo, "rev-parse", "HEAD")

    const dir = tmp()
    await createSnapshot(makeTask({ repo, base: rev, submodules: { "vendor/lib": { repo: sub } } }), dir)
    expect(readFileSync(join(dir, "vendor/lib/lib.txt"), "utf8")).toBe("v1\n")
  })

  test("setup commands run in the snapshot and a failing one aborts", async () => {
    const { repo, base } = makeRepo()
    const ok = tmp()
    await createSnapshot(makeTask({ repo, base, setup: ["echo ready > setup.txt"] }), ok)
    expect(readFileSync(join(ok, "setup.txt"), "utf8")).toBe("ready\n")
    await expect(createSnapshot(makeTask({ repo, base, setup: ["exit 3"] }), tmp())).rejects.toThrow("command failed")
  })
})
