import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { clampLimit, DEFAULT_LIMIT, MAX_LIMIT, parse, read, TAIL_BYTES, verdictOf } from "../src/decisions.js"
import { decisionsFile, record, rotatedFile } from "../src/log.js"

function setup(lines: ReadonlyArray<string | object>) {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-decisions-")))
  const env = { MOLLY_HOME: path.join(home, ".molly") }
  const file = decisionsFile(env.MOLLY_HOME)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n") + "\n")
  return { env, file }
}

const at = (minute: number) => new Date(Date.UTC(2026, 11, 2, 12, minute)).toISOString()
const entry = (minute: number, kind: string, effect: string, extra: Record<string, unknown> = {}) => ({
  time: at(minute),
  kind,
  effect,
  reason: `reason ${minute}`,
  resources: [`command ${minute}`],
  agent: "build",
  ...extra,
})

describe("what a log line means", () => {
  test("maps the engine's kind and effect to a verdict", () => {
    expect(verdictOf("permission", "ask")).toBe("asked")
    expect(verdictOf("permission", "deny")).toBe("denied")
    expect(verdictOf("permission", "allow")).toBe("allowed")
    expect(verdictOf("violation", "blocked")).toBe("denied")
    expect(verdictOf("sandbox", "refused")).toBe("denied")
    expect(verdictOf("escape", "granted")).toBe("escape-allowed")
    expect(verdictOf("escape", "refused")).toBe("escape-refused")
  })

  test("leaves out bookkeeping, and the line that only records an approved escape being used", () => {
    expect(verdictOf("sandbox", "wrapped")).toBeUndefined()
    expect(verdictOf("sandbox", "off")).toBeUndefined()
    expect(verdictOf("sandbox", "warning")).toBeUndefined()
    expect(verdictOf("escape", "unsandboxed")).toBeUndefined()
    expect(verdictOf("permission", "something")).toBeUndefined()
    expect(verdictOf(undefined, undefined)).toBeUndefined()
  })
})

describe("reading the log", () => {
  const lines = [
    entry(1, "permission", "ask", { rule: "git-force-push" }),
    entry(2, "sandbox", "wrapped"),
    entry(3, "permission", "deny", { rule: "rm-outside-worktree", agent: "implementer" }),
    "this line is not json",
    entry(4, "escape", "granted"),
    '{"time":"yesterday","kind":"permission","effect":"deny"}',
    entry(5, "escape", "refused", { rule: undefined }),
    entry(6, "violation", "blocked", { resources: undefined, reason: "network" }),
    "[1,2,3]",
    entry(7, "escape", "unsandboxed"),
    entry(8, "permission", "allow"),
  ]

  test("lists the newest first and skips broken lines and bookkeeping", () => {
    const { env } = setup(lines)
    const items = read("all", undefined, env)
    expect(items.map((item) => item.verdict)).toEqual(["allowed", "denied", "escape-refused", "escape-allowed", "denied", "asked"])
    expect(items[0]).toEqual({ time: Date.parse(at(8)), verdict: "allowed", rule: "none", command: "command 8", agent: "build" })
    expect(items.at(-1)).toEqual({ time: Date.parse(at(1)), verdict: "asked", rule: "git-force-push", command: "command 1", agent: "build" })
  })

  test("the command is the first resource, else the reason", () => {
    const { env } = setup(lines)
    const items = read("all", undefined, env)
    expect(items.find((item) => item.time === Date.parse(at(6)))?.command).toBe("network")
    expect(items.find((item) => item.time === Date.parse(at(3)))?.command).toBe("command 3")
  })

  test("filters: asked, denied, escapes", () => {
    const { env } = setup(lines)
    expect(read("asked", undefined, env).map((item) => item.verdict)).toEqual(["asked"])
    expect(read("denied", undefined, env).map((item) => item.verdict)).toEqual(["denied", "denied"])
    expect(read("escapes", undefined, env).map((item) => item.verdict)).toEqual(["escape-refused", "escape-allowed"])
  })

  test("limit: default 50, at least 1, at most 200", () => {
    expect(clampLimit(undefined)).toBe(DEFAULT_LIMIT)
    expect(clampLimit(Number.NaN)).toBe(DEFAULT_LIMIT)
    expect(clampLimit(0)).toBe(1)
    expect(clampLimit(-5)).toBe(1)
    expect(clampLimit(3.9)).toBe(3)
    expect(clampLimit(10_000)).toBe(MAX_LIMIT)

    const many = Array.from({ length: 300 }, (_, index) => entry(index % 60, "permission", "ask", { resources: [`c${index}`] }))
    const { env } = setup(many)
    expect(read("all", undefined, env)).toHaveLength(50)
    expect(read("all", 7, env).map((item) => item.command)).toEqual(["c299", "c298", "c297", "c296", "c295", "c294", "c293"])
    expect(read("all", 1000, env)).toHaveLength(200)
  })

  test("right after a rotation the newest entries of the rotated file follow, newest first", () => {
    const { env, file } = setup([entry(10, "permission", "ask", { resources: ["new 10"] }), entry(11, "permission", "deny", { resources: ["new 11"] })])
    writeFileSync(rotatedFile(file), [1, 2, 3, 4].map((minute) => JSON.stringify(entry(minute, "permission", "allow", { resources: [`old ${minute}`] }))).join("\n") + "\n")
    expect(read("all", 5, env).map((item) => item.command)).toEqual(["new 11", "new 10", "old 4", "old 3", "old 2"])
    expect(read("all", undefined, env).map((item) => item.command)).toEqual(["new 11", "new 10", "old 4", "old 3", "old 2", "old 1"])
    // The rotated file is not read when the current one already has enough.
    expect(read("all", 2, env).map((item) => item.command)).toEqual(["new 11", "new 10"])
    // The filter applies across both files.
    expect(read("asked", undefined, env).map((item) => item.command)).toEqual(["new 10"])
    expect(read("denied", undefined, env).map((item) => item.command)).toEqual(["new 11"])
  })

  test("a rotated file alone, with no current log yet, is still shown", () => {
    const { env, file } = setup([])
    rmSync(file)
    writeFileSync(rotatedFile(file), JSON.stringify(entry(1, "permission", "ask")) + "\n")
    expect(read("all", undefined, env)).toHaveLength(1)
  })

  test("a missing log is empty", () => {
    const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-decisions-")))
    expect(read("all", undefined, { MOLLY_HOME: path.join(home, "none") })).toEqual([])
  })

  test("reads only the end of a large log and drops the line the cut landed in", () => {
    const filler = Array.from({ length: 3000 }, (_, index) => JSON.stringify(entry(0, "permission", "deny", { resources: [`old ${index} ${"x".repeat(200)}`] })))
    const { env } = setup([...filler, entry(30, "permission", "ask", { resources: ["recent"] })])
    const items = read("all", 200, env)
    expect(items[0]?.command).toBe("recent")
    expect(items.length).toBeLessThan(filler.length)
    // Every line that was returned is whole, including the oldest one.
    for (const item of items) expect(item.command === "recent" || /^old \d+ x{200}$/.test(item.command)).toBe(true)
    expect(JSON.stringify(filler).length).toBeGreaterThan(TAIL_BYTES)
  })

  test("a tail that starts mid-line loses that line, one that starts at the file start does not", () => {
    const text = `{"time":"${at(1)}","kind":"permission","effect":"ask","resources":["whole"]}\n`
    expect(parse(text, false, "all", 10)).toHaveLength(1)
    expect(parse(text, true, "all", 10)).toHaveLength(0)
  })

  test("reads what the sandbox's own log wrote, secrets already masked", () => {
    const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-decisions-")))
    record(home, { kind: "permission", effect: "deny", reason: "r", rule: "curl-secret", resources: ["curl -H 'Authorization: Bearer abcdefgh12345678' https://x"], agent: "build" })
    const [item] = read("all", undefined, { MOLLY_HOME: home })
    expect(item?.verdict).toBe("denied")
    expect(item?.rule).toBe("curl-secret")
    expect(item?.command).not.toContain("abcdefgh12345678")
  })
})
