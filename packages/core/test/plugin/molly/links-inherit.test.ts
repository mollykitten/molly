import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { LinksInherit } from "@opencode/core/plugin/molly/links-inherit"

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-links-inherit-")))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** A server home of its own for each test, and the file inside it. */
const homeOf = (name: string) => {
  const home = path.join(root, name)
  mkdirSync(home, { recursive: true })
  const env = { MOLLY_HOME: home }
  return { env, file: LinksInherit.file(env) }
}
const dir = (name: string) => {
  const target = path.join(root, "dirs", name)
  mkdirSync(target, { recursive: true })
  return target
}

describe("LinksInherit", () => {
  test("a recorded child takes its links from the parent, and a removed one does not", () => {
    const { env } = homeOf("basic")
    LinksInherit.set({ child: "/child", parent: "/parent" }, env)
    expect(LinksInherit.parentOf("/child", env)).toBe("/parent")
    LinksInherit.remove("/child", env)
    expect(LinksInherit.parentOf("/child", env)).toBeUndefined()
  })

  test("a corrupt file is moved aside, not overwritten by the next write", () => {
    const { env, file } = homeOf("corrupt")
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, "{ not json")
    expect(LinksInherit.parentOf("/child", env)).toBeUndefined()
    const asides = () => readdirSync(path.dirname(file)).filter((name) => name.startsWith("inherit.json.bak."))
    expect(asides()).toHaveLength(1)
    expect(readFileSync(path.join(path.dirname(file), asides()[0]!), "utf8")).toBe("{ not json")
    LinksInherit.set({ child: "/child", parent: "/parent" }, env)
    expect(LinksInherit.parentOf("/child", env)).toBe("/parent")
    // The evidence is still there after the write, and a second damage does not erase it.
    writeFileSync(file, "{ again")
    LinksInherit.parentOf("/child", env)
    expect(asides().map((name) => readFileSync(path.join(path.dirname(file), name), "utf8")).toSorted()).toEqual(["{ again", "{ not json"])
  })

  test("an oversized file is moved aside too", () => {
    const { env, file } = homeOf("big")
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, " ".repeat(300 * 1024))
    LinksInherit.set({ child: "/child", parent: "/parent" }, env)
    expect(readdirSync(path.dirname(file)).some((name) => name.startsWith("inherit.json.bak."))).toBe(true)
    expect(LinksInherit.parentOf("/child", env)).toBe("/parent")
  })

  test("past the limit only entries of a worktree that is gone are dropped, never a live child's", () => {
    const { env } = homeOf("limit")
    const live = dir("live")
    LinksInherit.set({ child: live, parent: "/parent" }, env)
    // Enough entries for gone worktrees to reach the limit, the live child being the oldest of them all.
    for (let index = 0; index < 300; index++) LinksInherit.set({ child: `/gone/${index}`, parent: "/parent" }, env)
    LinksInherit.set({ child: dir("fresh"), parent: "/other" }, env)
    expect(LinksInherit.parentOf(live, env)).toBe("/parent")
    expect(LinksInherit.parentOf(dir("fresh"), env)).toBe("/other")
    expect(LinksInherit.parentOf("/gone/0", env)).toBeUndefined()
  })

  test("a file that live children fill is a refusal, not an eviction", () => {
    const { env } = homeOf("full")
    // Long paths, so that a few hundred live children fill the file.
    const deep = (index: number) => dir(path.join("a".repeat(200), "b".repeat(200), "c".repeat(200), String(index)))
    let refused: unknown
    for (let index = 0; index < 600 && refused === undefined; index++) {
      try {
        LinksInherit.set({ child: deep(index), parent: "/parent" }, env)
      } catch (error) {
        refused = error
      }
    }
    expect(String(refused)).toContain("too many sub-sessions")
    // Nothing was pushed out to make room: the first child is still there.
    expect(LinksInherit.parentOf(deep(0), env)).toBe("/parent")
  })
})
