import { describe, expect, test } from "bun:test"
import { TeamModels } from "./models.js"

const all = new Set([...TeamModels.defaults.fast, ...TeamModels.defaults.standard, ...TeamModels.defaults.advisor])

describe("TeamModels.pick", () => {
  test("takes the first available default of the slot", () => {
    expect(TeamModels.pick("fast", all)).toBe(TeamModels.defaults.fast[0])
    expect(TeamModels.pick("advisor", new Set([TeamModels.defaults.advisor[1]!]))).toBe(TeamModels.defaults.advisor[1])
  })

  test("returns undefined when no default is available, so the role inherits the parent's model", () => {
    expect(TeamModels.pick("standard", new Set(["other/model"]))).toBeUndefined()
    expect(TeamModels.pick("advisor", new Set())).toBeUndefined()
  })

  test("the brain has no slot", () => {
    expect(TeamModels.pick(undefined, all)).toBeUndefined()
  })
})

describe("TeamModels.spawnModel", () => {
  const base = { slot: "fast", explicit: false, configured: false, available: all } as const

  test("supplies the slot default for a role with no model of its own", () => {
    expect(TeamModels.spawnModel(base)).toBe(TeamModels.defaults.fast[0])
  })

  test("leaves a caller's explicit model or an existing child alone", () => {
    expect(TeamModels.spawnModel({ ...base, explicit: true })).toBeUndefined()
  })

  test("leaves a model the user configured alone", () => {
    expect(TeamModels.spawnModel({ ...base, configured: true })).toBeUndefined()
  })

  test("falls back to inheriting when the default is unavailable", () => {
    expect(TeamModels.spawnModel({ ...base, available: new Set() })).toBeUndefined()
  })
})

describe("TeamModels.unavailable", () => {
  const base = { slot: "advisor", explicit: false, configured: false, available: new Set<string>() } as const

  test("the advisor with no default available and no model of its own is unavailable", () => {
    expect(TeamModels.unavailable(base)).toBe(true)
  })

  test("a connected default, a configured model, or an explicit model or follow-up makes it available", () => {
    expect(TeamModels.unavailable({ ...base, available: new Set([TeamModels.defaults.advisor[2]!]) })).toBe(false)
    expect(TeamModels.unavailable({ ...base, configured: true })).toBe(false)
    expect(TeamModels.unavailable({ ...base, explicit: true })).toBe(false)
  })

  test("no other role is ever unavailable: they inherit the parent's model", () => {
    expect(TeamModels.unavailable({ ...base, slot: "fast" })).toBe(false)
    expect(TeamModels.unavailable({ ...base, slot: undefined })).toBe(false)
  })

  test("the advisor defaults include OpenRouter's catalog id for Kimi K3.1 Pro", () => {
    expect(TeamModels.defaults.advisor).toContain("openrouter/moonshotai/kimi-k3.1-pro")
  })
})
