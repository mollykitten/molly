import { describe, expect, test } from "bun:test"
import type { LanguageModelV3Prompt } from "@ai-sdk/provider"
import { ClaudeSystemPrompt } from "@opencode/core/plugin/provider/claude-agent/language-model/system-prompt"

const prompt = (...system: string[]): LanguageModelV3Prompt => [
  ...system.map((content) => ({ role: "system" as const, content })),
  { role: "user", content: [{ type: "text", text: "hi" }] },
]

describe("Claude system prompt", () => {
  test("a chat sends the session's own system text as a custom prompt, not Claude Code's preset", () => {
    const system = ClaudeSystemPrompt.chat(prompt("MOLLY-PROMPT", "INSTRUCTIONS"), "ses_a")
    expect(system).toEqual({ type: "custom", prompt: "MOLLY-PROMPT\n\nINSTRUCTIONS", snapshot: false })
  })

  test("a branch sends its chat's prompt so the prompt cache matches", () => {
    const chat = ClaudeSystemPrompt.chat(prompt("CHAT"), "ses_b")
    expect(ClaudeSystemPrompt.branch(prompt("COMPACTION"), "ses_b")).toEqual(chat)
  })

  test("a branch of a chat this process has not seen sends its own text", () => {
    expect(ClaudeSystemPrompt.branch(prompt("OWN"), "ses_unseen")).toEqual({
      type: "custom",
      prompt: "OWN",
      snapshot: false,
    })
  })

  test("a standalone task sends its own text, or a neutral helper line when it has none", () => {
    expect(ClaudeSystemPrompt.utility(prompt("TITLE-TASK"))).toBe("TITLE-TASK")
    expect(ClaudeSystemPrompt.utility(prompt())).toContain("text generation helper")
  })
})
