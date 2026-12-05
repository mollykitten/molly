import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { TeamModels } from "./models.js"
import { TeamSlots } from "./slots.js"

describe("TeamSlots.parse", () => {
  test("reads the three slots", () => {
    expect(TeamSlots.parse(`{ "fast": "claude-agent/haiku", "standard": "a/b", "advisor": "x/y/z" }`)).toEqual({
      value: { fast: "claude-agent/haiku", standard: "a/b", advisor: "x/y/z" },
    })
  })

  test("reads the Auto reviewer's slot beside the others", () => {
    expect(TeamSlots.parse(`{ "autoReviewer": "claude-agent/haiku" }`)).toEqual({ value: { autoReviewer: "claude-agent/haiku" } })
    expect(TeamSlots.SLOTS).toEqual(["fast", "standard", "advisor", "autoReviewer"])
    // Its default is the fast slot's.
    expect(TeamModels.defaults.autoReviewer).toEqual(TeamModels.defaults.fast)
  })

  test("keeps what is good and reports the rest", () => {
    const parsed = TeamSlots.parse(`{ "fast": "haiku", "standard": "a/b", "slow": "c/d" }`)

    expect(parsed.value).toEqual({ standard: "a/b" })
    expect(parsed.warning).toContain("fast: not provider/model")
    expect(parsed.warning).toContain("slow: unknown slot")
  })

  test("a file that is not an object, or not JSON, gives no choices and says so", () => {
    expect(TeamSlots.parse("[]")).toEqual({ value: {}, warning: "expected an object" })
    expect(TeamSlots.parse("{ fast: ")).toEqual({ value: {}, warning: "not valid JSON" })
  })
})

describe("TeamSlots.load", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "molly-slots-"))
  const env = { MOLLY_HOME: home }

  test("no file is no choices, without a warning", () => {
    expect(TeamSlots.load(env)).toEqual({ value: {} })
  })

  test("reads $MOLLY_HOME/team/slots.json fresh each time", () => {
    mkdirSync(path.join(home, "team"), { recursive: true })
    writeFileSync(TeamSlots.file(env), `{ "fast": "a/b" }`)
    expect(TeamSlots.load(env).value).toEqual({ fast: "a/b" })
    writeFileSync(TeamSlots.file(env), `{ "fast": "c/d" }`)
    expect(TeamSlots.load(env).value).toEqual({ fast: "c/d" })
  })

  test("a file that is not a regular file is not read", () => {
    rmSync(TeamSlots.file(env))
    mkdirSync(path.join(home, "elsewhere"))
    symlinkSync(path.join(home, "elsewhere"), TeamSlots.file(env))
    expect(TeamSlots.load(env)).toEqual({ value: {}, warning: "not a settings file" })
  })

  test("a leading ~ in MOLLY_HOME is expanded, as everywhere else in molly", () => {
    expect(TeamSlots.file({ MOLLY_HOME: "~/molly-home" })).toBe(path.join(os.homedir(), "molly-home", "team", "slots.json"))
    expect(TeamSlots.file({})).toBe(path.join(os.homedir(), ".molly", "team", "slots.json"))
  })
})

describe("a slot choice in TeamModels", () => {
  const defaults = new Set([...TeamModels.defaults.fast])

  test("comes before the default when it is available", () => {
    const available = new Set([...defaults, "claude-agent/haiku"])

    expect(TeamModels.pick("fast", available, "claude-agent/haiku")).toBe("claude-agent/haiku")
    expect(TeamModels.pick("fast", available)).toBe(TeamModels.defaults.fast[0])
  })

  test("is skipped while its model is not connected, so a role never loses its model to a gone provider", () => {
    expect(TeamModels.pick("fast", defaults, "claude-agent/haiku")).toBe(TeamModels.defaults.fast[0])
    expect(TeamModels.pick("fast", new Set(), "claude-agent/haiku")).toBeUndefined()
  })

  test("decides a spawn unless the role or the call already named a model", () => {
    const base = { slot: "fast" as const, explicit: false, configured: false, available: new Set(["claude-agent/haiku"]), choice: "claude-agent/haiku" }

    expect(TeamModels.spawnModel(base)).toBe("claude-agent/haiku")
    expect(TeamModels.spawnModel({ ...base, configured: true })).toBeUndefined()
    expect(TeamModels.spawnModel({ ...base, explicit: true })).toBeUndefined()
  })

  test("a chosen advisor model makes the advisor available where no default is connected", () => {
    const facts = { slot: "advisor" as const, explicit: false, configured: false, available: new Set(["claude-agent/opus"]) }

    expect(TeamModels.unavailable(facts)).toBe(true)
    expect(TeamModels.unavailable({ ...facts, choice: "claude-agent/opus" })).toBe(false)
    expect(TeamModels.unavailable({ ...facts, choice: "claude-agent/gone" })).toBe(true)
  })
})
