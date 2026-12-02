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
