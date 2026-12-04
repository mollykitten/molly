import { describe, expect, test } from "bun:test"
import { MollyClaudeImport } from "../src/molly-claude-import.js"
import { MollyOnboarding } from "../src/molly-onboarding.js"

describe("molly.claude-import definition", () => {
  test("declares scan, apply and the changed event, and nothing that could carry a secret in", () => {
    expect(MollyClaudeImport.Definition.id).toBe("molly.claude-import")
    expect(Object.keys(MollyClaudeImport.Definition.methods).toSorted()).toEqual(["apply", "scan"])
    expect(Object.keys(MollyClaudeImport.Definition.events)).toEqual(["changed"])
  })

  test("an item has names of secrets, never values: no field of it can hold a value of one", () => {
    const fields = Object.keys(MollyClaudeImport.Item.fields)
    expect(fields).toContain("secrets")
    for (const field of fields) expect(field).not.toMatch(/env|header|token|password|value/i)
  })
})

describe("molly.onboarding definition", () => {
  test("declares get, finish, reset and the changed event", () => {
    expect(MollyOnboarding.Definition.id).toBe("molly.onboarding")
    expect(Object.keys(MollyOnboarding.Definition.methods).toSorted()).toEqual(["finish", "get", "reset"])
    expect(Object.keys(MollyOnboarding.Definition.events)).toEqual(["changed"])
  })
})
