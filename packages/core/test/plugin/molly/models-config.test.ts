import { afterAll, describe, expect, test } from "bun:test"
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { parse } from "jsonc-parser"
import { Effect } from "effect"
import { ModelsConfig as C } from "../../../src/plugin/molly/models-config"

const tmp = mkdtempSync(path.join(os.tmpdir(), "molly-models-config-"))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const label = "config"
const json = (text: string) => parse(text) as Record<string, any>

describe("editRoleModel", () => {
  test("sets agents.<role>.model in an empty file", () => {
    expect(json(C.editRoleModel("", "scout", "anthropic/claude-haiku-5-5", label))).toEqual({
      agents: { scout: { model: "anthropic/claude-haiku-5-5" } },
    })
  })

  test("keeps comments, other keys and other roles", () => {
    const before = `{
  // my shell
  "shell": "/bin/zsh",
  "agents": {
    "verifier": { "model": "a/b", "disabled": false }
  }
}
`
    const after = C.editRoleModel(before, "scout", "x/y", label)

    expect(after).toContain("// my shell")
    expect(json(after).shell).toBe("/bin/zsh")
    expect(json(after).agents.verifier).toEqual({ model: "a/b", disabled: false })
    expect(json(after).agents.scout.model).toBe("x/y")
  })

  test("replaces a model written as an object", () => {
    const before = `{ "agents": { "scout": { "model": { "providerID": "a", "model": "b", "variant": "fast" }, "color": "red" } } }`
    const after = json(C.editRoleModel(before, "scout", "x/y", label))

    expect(after.agents.scout).toEqual({ model: "x/y", color: "red" })
  })

  test("clearing removes the key and the containers it leaves empty, but not a sibling", () => {
    expect(json(C.editRoleModel(`{ "agents": { "scout": { "model": "a/b" } } }`, "scout", null, label))).toEqual({})

    const kept = json(C.editRoleModel(`{ "agents": { "scout": { "model": "a/b", "color": "red" }, "verifier": { "model": "c/d" } } }`, "scout", null, label))

    expect(kept.agents).toEqual({ scout: { color: "red" }, verifier: { model: "c/d" } })
  })

  test("clearing a role that has no model changes nothing it should not", () => {
    const before = `{ "shell": "/bin/zsh" }\n`

    expect(C.editRoleModel(before, "scout", null, label)).toBe(before)
  })

  test("refuses a file that does not parse, and says nothing was written", () => {
    expect(() => C.editRoleModel(`{ "agents": `, "scout", "a/b", "opencode.jsonc")).toThrow(/not valid JSON, so nothing was written/)
    expect(() => C.editRoleModel(`[1, 2]`, "scout", "a/b", label)).toThrow(C.Invalid)
  })

  test("refuses a file whose agents is not an object", () => {
    expect(() => C.editRoleModel(`{ "agents": [] }`, "scout", "a/b", label)).toThrow(C.Invalid)
  })

  test("ends the file with a newline", () => {
    expect(C.editRoleModel("{}", "scout", "a/b", label).endsWith("\n")).toBe(true)
  })
})

describe("readRoleModel", () => {
  test("reads a string, drops a variant, reads an object", () => {
    expect(C.readRoleModel(`{ "agents": { "scout": { "model": "a/b#high" } } }`, "scout")).toBe("a/b")
    expect(C.readRoleModel(`{ "agents": { "scout": { "model": { "providerID": "a", "model": "b" } } } }`, "scout")).toBe("a/b")
  })

  test("says nothing for a missing key, a missing file and a file that does not parse", () => {
    expect(C.readRoleModel(`{ "agents": {} }`, "scout")).toBeNull()
    expect(C.readRoleModel(undefined, "scout")).toBeNull()
    expect(C.readRoleModel(`{ nope`, "scout")).toBeNull()
  })
})

describe("editSlot", () => {
  test("sets and clears a slot and keeps the others", () => {
    const set = C.editSlot(`{ "fast": "a/b" }`, "standard", "claude-agent/sonnet", label)

    expect(JSON.parse(set)).toEqual({ fast: "a/b", standard: "claude-agent/sonnet" })
    expect(JSON.parse(C.editSlot(set, "fast", null, label))).toEqual({ standard: "claude-agent/sonnet" })
    expect(JSON.parse(C.editSlot("", "advisor", "x/y", label))).toEqual({ advisor: "x/y" })
  })

  test("refuses a model that is not provider/model and a file that is not plain JSON", () => {
    expect(() => C.editSlot("{}", "fast", "haiku", label)).toThrow(/provider\/model/)
    expect(() => C.editSlot(`{ // note\n "fast": "a/b" }`, "standard", "x/y", label)).toThrow(/not plain JSON/)
    expect(() => C.editSlot("[]", "fast", "x/y", label)).toThrow(C.Invalid)
  })
})

describe("editRouting", () => {
  const before = `{
  "cheap": "old/cheap",
  "routes": { "title": "t/t" },
  "allow": ["x/y"],
  "warnAt": 0.7,
  "caps": { "day": 10 }
}
`

  test("changes only what it was asked to; routes, allow, warnAt and caps survive", () => {
    const after = json(C.editRouting(before, { cheap: "new/cheap", escalationModel: "big/model", auto: true }, label))

    expect(after.cheap).toBe("new/cheap")
    expect(after.escalation).toEqual({ model: "big/model", auto: true })
    expect(after.routes).toEqual({ title: "t/t" })
    expect(after.allow).toEqual(["x/y"])
    expect(after.warnAt).toBe(0.7)
    expect(after.caps).toEqual({ day: 10 })
  })

  test("null clears, and an emptied escalation goes away", () => {
    const set = C.editRouting(before, { escalationModel: "big/model" }, label)
    const cleared = json(C.editRouting(set, { escalationModel: null, cheap: null }, label))

    expect(cleared.escalation).toBeUndefined()
    expect(cleared.cheap).toBeUndefined()
    expect(cleared.routes).toEqual({ title: "t/t" })
  })

  test("auto false is written, not dropped", () => {
    expect(json(C.editRouting("{}", { auto: false }, label)).escalation).toEqual({ auto: false })
  })

  test("refuses a model that is not provider/model", () => {
    expect(() => C.editRouting("{}", { cheap: "just-a-name" }, label)).toThrow(/provider\/model/)
    expect(() => C.editRouting("{}", { escalationModel: "a/ b" }, label)).toThrow(C.Invalid)
  })

  test("refuses a file that does not parse", () => {
    expect(() => C.editRouting("{ cheap: ", { auto: true }, label)).toThrow(/nothing was written/)
  })
})

describe("caps", () => {
  test("sets and removes one scope and keeps the others", () => {
    const set = C.editCap(`{ "cheap": "a/b", "caps": { "day": 10, "month": 100 } }`, "session", 2.5, label)

    expect(json(set).caps).toEqual({ day: 10, month: 100, session: 2.5 })

    const removed = json(C.editCap(set, "session", null, label))

    expect(removed.caps).toEqual({ day: 10, month: 100 })
    expect(removed.cheap).toBe("a/b")
    expect(json(C.editCap(`{ "caps": { "day": 10 } }`, "day", null, label)).caps).toBeUndefined()
  })

  test("a cap is a positive amount, to the cent", () => {
    expect(json(C.editCap("{}", "day", 1.999, label)).caps.day).toBe(2)

    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => C.editCap("{}", "day", bad, label)).toThrow(C.Invalid)
  })

  test("reads a cap, and ignores one that is not an amount", () => {
    expect(C.readCap(`{ "caps": { "day": 8 } }`, "day")).toBe(8)
    expect(C.readCap(`{ "caps": { "day": -3, "month": "x" } }`, "day")).toBeNull()
    expect(C.readCap(`{ "caps": { "day": -3, "month": "x" } }`, "month")).toBeNull()
    expect(C.readCap(undefined, "day")).toBeNull()
  })
})

describe("a project can only lower a cap", () => {
  test("refuses an amount above the user's cap, with what the user's cap is", () => {
    expect(() => C.requireProjectCap(25, 20)).toThrow(/can only lower a cap\. Yours is \$20/)
    expect(() => C.requireProjectCap(20.01, 20)).toThrow(C.Invalid)
  })

  test("allows the same amount, a lower one, and any amount where the user has no cap", () => {
    expect(C.requireProjectCap(20, 20)).toBe(20)
    expect(C.requireProjectCap(5, 20)).toBe(5)
    expect(C.requireProjectCap(500, undefined)).toBe(500)
  })
})

describe("the files", () => {
  test("a config write goes to the file the loader reads last, else opencode.jsonc", () => {
    const dir = mkdtempSync(path.join(tmp, "target-"))

    expect(C.configFile(dir)).toBe(path.join(dir, "opencode.jsonc"))
    writeFileSync(path.join(dir, "opencode.json"), "{}")
    expect(C.configFile(dir)).toBe(path.join(dir, "opencode.json"))
    writeFileSync(path.join(dir, "opencode.jsonc"), "{}")
    expect(C.configFile(dir)).toBe(path.join(dir, "opencode.jsonc"))
  })

  test("writeText creates the folders, leaves no temporary file behind and replaces the text", () => {
    const dir = mkdtempSync(path.join(tmp, "write-"))
    const file = path.join(dir, "a", "b", "routing.json")

    C.writeText(file, "{}\n")
    C.writeText(file, `{ "cheap": "a/b" }\n`)

    expect(readFileSync(file, "utf8")).toBe(`{ "cheap": "a/b" }\n`)
    expect(readdirSync(path.dirname(file))).toEqual(["routing.json"])
  })

  test("readText: nothing for a missing file, refuses a file that is not a small regular file", () => {
    const dir = mkdtempSync(path.join(tmp, "read-"))
    const big = path.join(dir, "big.json")
    const link = path.join(dir, "link.json")

    expect(C.readText(path.join(dir, "none.json"))).toBeUndefined()
    writeFileSync(big, " ".repeat(C.MAX_FILE + 1))
    expect(() => C.readText(big)).toThrow(C.Invalid)
    mkdirSync(path.join(dir, "folder"))
    symlinkSync(path.join(dir, "folder"), link)
    expect(() => C.readText(link)).toThrow(C.Invalid)
  })
})

describe("writeText on a symlinked file", () => {
  test("writes through to the real file, and the link stays a link", () => {
    const dir = mkdtempSync(path.join(tmp, "link-"))
    const real = path.join(dir, "dotfiles", "routing.json")
    const link = path.join(dir, "home", "settings.json")

    mkdirSync(path.dirname(real), { recursive: true })
    mkdirSync(path.dirname(link), { recursive: true })
    writeFileSync(real, "{}\n")
    symlinkSync(real, link)

    C.writeText(link, `{ "cheap": "a/b" }\n`)

    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(readlinkSync(link)).toBe(real)
    expect(readFileSync(real, "utf8")).toBe(`{ "cheap": "a/b" }\n`)
    expect(readdirSync(path.dirname(real))).toEqual(["routing.json"])
    expect(readdirSync(path.dirname(link))).toEqual(["settings.json"])
  })

  test("follows a chain of links, and a link to a file that is not there yet", () => {
    const dir = mkdtempSync(path.join(tmp, "chain-"))
    const real = path.join(dir, "real", "slots.json")
    const middle = path.join(dir, "middle.json")
    const outer = path.join(dir, "outer.json")

    mkdirSync(path.dirname(real), { recursive: true })
    symlinkSync(real, middle)
    symlinkSync(middle, outer)

    C.writeText(outer, "{}\n")

    expect(lstatSync(outer).isSymbolicLink() && lstatSync(middle).isSymbolicLink()).toBe(true)
    expect(readFileSync(real, "utf8")).toBe("{}\n")
    expect(C.realTarget(outer)).toBe(realpathOf(real))
  })

  test("a file keeps the mode it had, and a link's target keeps its own", () => {
    const dir = mkdtempSync(path.join(tmp, "mode-"))
    const real = path.join(dir, "real.json")
    const link = path.join(dir, "link.json")

    writeFileSync(real, "{}\n")
    chmodSync(real, 0o600)
    symlinkSync(real, link)
    C.writeText(link, `{ "a": 1 }\n`)
    expect(statSync(real).mode & 0o7777).toBe(0o600)

    const plain = path.join(dir, "plain.json")

    writeFileSync(plain, "{}\n")
    chmodSync(plain, 0o640)
    C.writeText(plain, `{ "a": 2 }\n`)
    expect(statSync(plain).mode & 0o7777).toBe(0o640)
  })
})

const realpathOf = (file: string) => path.join(C.realTarget(path.dirname(file)), path.basename(file))

describe("one lock per real file for the whole process", () => {
  test("a file, a link to it and another spelling of it share a lock; another file does not", () => {
    const dir = mkdtempSync(path.join(tmp, "lock-"))
    const file = path.join(dir, "settings.json")
    const other = path.join(dir, "other.json")

    writeFileSync(file, "{}")
    symlinkSync(file, path.join(dir, "alias.json"))

    expect(C.lockOf(path.join(dir, "alias.json"))).toBe(C.lockOf(file))
    expect(C.lockOf(path.join(dir, "sub", "..", "settings.json"))).toBe(C.lockOf(file))
    expect(C.lockOf(other)).not.toBe(C.lockOf(file))
  })

  test("two writers of one file do not interleave, and two files do not wait for each other", async () => {
    const dir = mkdtempSync(path.join(tmp, "serial-"))
    const a = path.join(dir, "a.json")
    const b = path.join(dir, "b.json")
    const log: string[] = []
    const job = (name: string, files: string[]) =>
      C.withLocks(files)(
        Effect.gen(function* () {
          log.push(`${name} start`)
          yield* Effect.sleep("30 millis")
          log.push(`${name} end`)
        }),
      )

    await Effect.runPromise(Effect.all([job("one", [a]), job("two", [a]), job("three", [b])], { concurrency: "unbounded" }))

    const at = (entry: string) => log.indexOf(entry)

    // `one` and `two` never overlap: one of them finishes before the other starts.
    expect(at("one end") < at("two start") || at("two end") < at("one start")).toBe(true)
    // `three` holds another file: it started before the first of them finished.
    expect(at("three start") < Math.min(at("one end"), at("two end"))).toBe(true)
  })

  test("writers that need the same two files in opposite orders do not deadlock", async () => {
    const dir = mkdtempSync(path.join(tmp, "order-"))
    const a = path.join(dir, "a.json")
    const b = path.join(dir, "b.json")
    const run = (files: string[]) => C.withLocks(files)(Effect.sleep("10 millis"))

    await Effect.runPromise(Effect.all([run([a, b]), run([b, a]), run([a, b]), run([b, a])], { concurrency: "unbounded" }))
  })
})
