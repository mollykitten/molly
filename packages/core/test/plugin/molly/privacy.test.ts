import { describe, expect, test } from "bun:test"
import { MollyPrivacy } from "@opencode/core/plugin/molly/privacy"

describe("helper-call privacy", () => {
  test("OpenRouter helper calls ask for endpoints that do not train on the data, by default", () => {
    expect(MollyPrivacy.helperOptions("openrouter", {})).toEqual({ provider: { data_collection: "deny" } })
  })

  test("fallbacks are left on: only data_collection is set, so OpenRouter filters the fallbacks by the same condition", () => {
    const options = MollyPrivacy.helperOptions("openrouter", {})
    expect(Object.keys(options?.provider ?? {})).toEqual(["data_collection"])
  })

  test("other providers are untouched", () => {
    for (const id of ["anthropic", "claude-agent", "openai", "test-provider"]) expect(MollyPrivacy.helperOptions(id, {})).toBeUndefined()
  })

  test("the user can turn it off", () => {
    for (const value of ["allow", "off", "0", "false", "no", " ALLOW "])
      expect(MollyPrivacy.helperOptions("openrouter", { [MollyPrivacy.ENV]: value })).toBeUndefined()
  })

  test("any other value keeps it on", () => {
    for (const value of ["", "deny", "yes", "garbage"])
      expect(MollyPrivacy.helperOptions("openrouter", { [MollyPrivacy.ENV]: value })).toEqual({ provider: { data_collection: "deny" } })
  })
})
