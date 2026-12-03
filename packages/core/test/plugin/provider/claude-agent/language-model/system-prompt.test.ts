import { describe, expect, test } from "bun:test"
import { ClaudeSystemPrompt } from "@opencode/core/plugin/provider/claude-agent/language-model/system-prompt"

describe("Claude system prompt", () => {
  test("without molly's overlay the append block is what upstream sends", () => {
    const system = ClaudeSystemPrompt.make("ROLE", "INSTRUCTIONS")
    expect(system.preset).toBe("claude_code")
    expect(system.append).toContain("<runtime_info>")
    expect(system.append).toContain("# Agent role (from OpenCode)\nROLE")
    expect(system.append).not.toContain("from Molly")
  })

  test("molly's overlay goes after the runtime info and before the role and the instructions", () => {
    const system = ClaudeSystemPrompt.make("ROLE", "INSTRUCTIONS", "OVERLAY-TEXT")
    const append = system.append
    const at = (text: string) => append.indexOf(text)
    expect(at("<runtime_info>")).toBeGreaterThanOrEqual(0)
    expect(at("<runtime_info>")).toBeLessThan(at("OVERLAY-TEXT"))
    expect(at("OVERLAY-TEXT")).toBeLessThan(at("ROLE"))
    expect(at("ROLE")).toBeLessThan(at("INSTRUCTIONS"))
    // The preset stays: this is ordinary Claude Code usage, and molly's text is added to it.
    expect(system.preset).toBe("claude_code")
  })

  test("a chat and its branches get the same text when they are given the same inputs", () => {
    expect(ClaudeSystemPrompt.make("ROLE", "INSTRUCTIONS", "OVERLAY")).toEqual(
      ClaudeSystemPrompt.make("ROLE", "INSTRUCTIONS", "OVERLAY"),
    )
  })
})
