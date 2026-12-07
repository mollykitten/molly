import { describe, expect, test } from "bun:test"
import { loadAllTasks, selectTasks, validateTask } from "../src/tasks"
import { makeTask } from "./helpers"

const good = {
  id: "demo-task",
  title: "Demo",
  category: "bugfix",
  lang: "go",
  repo: "~/dev/x",
  base: "8c4f824bdf731f517bb1ac0ebd03b692c8e88155",
  check: { type: "command", run: "go test ./..." },
}

describe("validateTask", () => {
  test("accepts a well formed task", () => {
    expect(validateTask(good, "demo-task")).toEqual([])
  })

  test("rejects bad ids, categories and hashes", () => {
    const errors = validateTask({ ...good, id: "Bad ID", category: "chore", base: "zzz" })
    expect(errors.join("\n")).toContain("id must be")
    expect(errors.join("\n")).toContain("category must be")
    expect(errors.join("\n")).toContain("base must be a commit hash")
  })

  test("id must match the directory", () => {
    expect(validateTask(good, "other")[0]).toContain("must equal the directory name")
  })

  test("overlay needs a fix commit, a relative path and a sha256", () => {
    const overlay = [{ path: "a_test.go", sha256: "a".repeat(64) }]
    expect(validateTask({ ...good, check: { type: "command", run: "x", overlay } })).toContain("check.overlay needs task.fix")
    const withFix = { ...good, fix: "8c4f824", check: { type: "command", run: "x", overlay } }
    expect(validateTask(withFix)).toEqual([])
    const escape = { ...withFix, check: { type: "command", run: "x", overlay: [{ path: "../x", sha256: "a".repeat(64) }] } }
    expect(validateTask(escape).join()).toContain("relative path")
  })

  test("answer checks need valid regular expressions", () => {
    expect(validateTask({ ...good, check: { type: "answer", all: ["fine"] } })).toEqual([])
    expect(validateTask({ ...good, check: { type: "answer", all: [] } }).join()).toContain("at least one regex")
    expect(validateTask({ ...good, check: { type: "answer", all: ["("] } }).join()).toContain("invalid regex")
  })
})

describe("selectTasks", () => {
  const tasks = [makeTask({ id: "acme-core-a" }), makeTask({ id: "acme-core-b" }), makeTask({ id: "acme-app-a" })]
  test("all, ids and prefix patterns", () => {
    expect(selectTasks(tasks, undefined)).toHaveLength(3)
    expect(selectTasks(tasks, "acme-core-*").map((t) => t.id)).toEqual(["acme-core-a", "acme-core-b"])
    expect(selectTasks(tasks, "acme-app-a,acme-core-b").map((t) => t.id)).toEqual(["acme-core-b", "acme-app-a"])
  })
  test("an unknown pattern is an error, not an empty run", () => {
    expect(() => selectTasks(tasks, "nope")).toThrow('no task matches "nope"')
  })
})

describe("bundled task set", () => {
  const tasks = loadAllTasks()
  test("every task loads, has a prompt and a unique id", () => {
    expect(new Set(tasks.map((t) => t.id)).size).toBe(tasks.length)
    for (const t of tasks) expect(t.prompt.length).toBeGreaterThan(40)
  })
  test("the set is big enough and mixed", () => {
    expect(tasks.length).toBeGreaterThanOrEqual(15)
    expect(new Set(tasks.map((t) => t.category)).size).toBeGreaterThanOrEqual(5)
    expect(new Set(tasks.map((t) => t.lang)).size).toBe(3)
  })
  test("prompts stay free of commit hashes and of the word hidden", () => {
    for (const t of tasks) {
      expect(t.prompt).not.toMatch(/\b[0-9a-f]{7,40}\b/)
      expect(t.prompt.toLowerCase()).not.toContain("hidden test")
    }
  })
  test("no task directory carries source files of the user's repositories", () => {
    // Task directories hold only task.json and prompt.md.
    const { readdirSync } = require("node:fs") as typeof import("node:fs")
    for (const t of tasks) expect(readdirSync(t.dir).sort()).toEqual(["prompt.md", "task.json"])
  })
})
