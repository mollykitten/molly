import { describe, expect, test } from "bun:test"
import { ClaudeSystemPrompt } from "@opencode/core/plugin/provider/claude-agent/language-model/system-prompt"

describe("Claude system prompt", () => {
  test("without molly's base the append block is what upstream sends", () => {
    const system = ClaudeSystemPrompt.make("ROLE", "INSTRUCTIONS")
    expect(system.preset).toBe("claude_code")
    expect(system.append).toContain("<runtime_info>")
    expect(system.append).toContain("# Agent role (from OpenCode)\nROLE")
    expect(system.append).not.toContain("from Molly")
  })

  test("molly's base goes after the runtime info and before the role and the instructions", () => {
    const system = ClaudeSystemPrompt.make("ROLE", "INSTRUCTIONS", "BASE-TEXT")
    const append = system.append
    const at = (text: string) => append.indexOf(text)
    expect(at("<runtime_info>")).toBeGreaterThanOrEqual(0)
    expect(at("<runtime_info>")).toBeLessThan(at("BASE-TEXT"))
    expect(at("BASE-TEXT")).toBeLessThan(at("ROLE"))
    expect(at("ROLE")).toBeLessThan(at("INSTRUCTIONS"))
    // The preset stays: the subscription login expects Claude Code's own prompt, and molly's text is added to it.
    expect(system.preset).toBe("claude_code")
  })

  test("a chat and its branches get the same text when they are given the same inputs", () => {
    expect(ClaudeSystemPrompt.make("ROLE", "INSTRUCTIONS", "BASE")).toEqual(
      ClaudeSystemPrompt.make("ROLE", "INSTRUCTIONS", "BASE"),
    )
  })
})
