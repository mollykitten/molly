import { describe, expect, test } from "bun:test"
import { ClaudeModels } from "@opencode/core/plugin/molly/claude-import-models"

const none: ClaudeModels.Context = { available: new Set(), slots: {} }
const connected: ClaudeModels.Context = {
  available: new Set(["claude-agent/haiku", "claude-agent/sonnet", "claude-agent/opus", "claude-agent/claude-opus-5-5"]),
  slots: {},
}
const others: ClaudeModels.Context = {
  available: new Set(["openrouter/deepseek/deepseek-v4-flash", "openrouter/moonshotai/kimi-k3.1-pro", "acme/fast-one"]),
  slots: {},
}

describe("Claude model → Molly model", () => {
  test("no model and inherit say nothing", () => {
    expect(ClaudeModels.map(undefined, connected)).toBeUndefined()
    expect(ClaudeModels.map("inherit", connected)).toBeUndefined()
    expect(ClaudeModels.map("  ", connected)).toBeUndefined()
  })

  test("with Claude Agent connected the same family is used, an exact id when it is listed", () => {
    expect(ClaudeModels.map("haiku", connected)).toMatchObject({ claude: "haiku", mapped: "claude-agent/haiku" })
    expect(ClaudeModels.map("sonnet", connected)).toMatchObject({ mapped: "claude-agent/sonnet" })
    expect(ClaudeModels.map("opus", connected)).toMatchObject({ mapped: "claude-agent/opus" })
    expect(ClaudeModels.map("claude-opus-5-5", connected)).toMatchObject({ mapped: "claude-agent/claude-opus-5-5" })
    // a full id that is not listed falls back to its family
    expect(ClaudeModels.map("claude-sonnet-5-5", connected)).toMatchObject({ mapped: "claude-agent/sonnet" })
    expect(ClaudeModels.map("fable", connected)).toMatchObject({ mapped: "claude-agent/opus" })
  })

  test("without Claude Agent: haiku is the fast slot, sonnet the standard slot, opus is left to the brain", () => {
    expect(ClaudeModels.map("haiku", others)).toMatchObject({ mapped: "openrouter/deepseek/deepseek-v4-flash", note: expect.stringContaining("fast") })
    expect(ClaudeModels.map("sonnet", others)).toMatchObject({ mapped: "openrouter/moonshotai/kimi-k3.1-pro" })
    const opus = ClaudeModels.map("opus", others)
    expect(opus?.mapped).toBeUndefined()
    expect(opus?.note).toMatch(/brain/)
  })

  test("the user's slot choice wins over the default, while it is available", () => {
    const chosen: ClaudeModels.Context = { ...others, slots: { fast: "acme/fast-one" } }
    expect(ClaudeModels.map("haiku", chosen)?.mapped).toBe("acme/fast-one")
    const gone: ClaudeModels.Context = { ...others, slots: { fast: "acme/not-connected" } }
    expect(ClaudeModels.map("haiku", gone)?.mapped).toBe("openrouter/deepseek/deepseek-v4-flash")
  })

  test("nothing available for the slot, or an unknown value: empty, with the reason", () => {
    const empty = ClaudeModels.map("haiku", none)
    expect(empty?.mapped).toBeUndefined()
    expect(empty?.note).toMatch(/no model is available/)
    const unknown = ClaudeModels.map("gpt-9", connected)
    expect(unknown).toEqual({ claude: "gpt-9", note: expect.stringContaining("Unknown model") })
  })
})
