import { describe, expect, test } from "bun:test"
import type { LanguageModelV3Prompt } from "@ai-sdk/provider"
import { ClaudeSystemPrompt } from "@opencode/core/plugin/provider/claude-agent/language-model/system-prompt"

const prompt = (...system: string[]): LanguageModelV3Prompt => [
  ...system.map((content) => ({ role: "system" as const, content })),
  { role: "user", content: [{ type: "text", text: "hi" }] },
]

describe("Claude system prompt", () => {
  // molly: a custom prompt in place of the preset got the subscription to bill Molly's chats as a third-party app.
  test("a chat runs on Claude Code's preset with the session's system text appended", () => {
    const system = ClaudeSystemPrompt.chat(prompt("MOLLY-BLOCKS", "INSTRUCTIONS"), "ses_a")
    expect(system).toEqual({
      type: "preset",
      preset: "claude_code",
      snapshot: false,
      append: "MOLLY-BLOCKS\n\nINSTRUCTIONS",
    })
  })

  test("a chat with no system text of its own gets the bare preset", () => {
    expect(ClaudeSystemPrompt.chat(prompt(), "ses_empty")).toEqual({
      type: "preset",
      preset: "claude_code",
      snapshot: false,
    })
  })

  test("a branch sends its chat's prompt so the prompt cache matches", () => {
    const chat = ClaudeSystemPrompt.chat(prompt("CHAT"), "ses_b")
    expect(ClaudeSystemPrompt.branch(prompt("COMPACTION"), "ses_b")).toEqual(chat)
  })

  test("a branch of a chat this process has not seen sends the preset with its own text", () => {
    expect(ClaudeSystemPrompt.branch(prompt("OWN"), "ses_unseen")).toEqual({
      type: "preset",
      preset: "claude_code",
      snapshot: false,
      append: "OWN",
    })
  })

  test("a standalone task sends its own text, or a neutral helper line when it has none", () => {
    expect(ClaudeSystemPrompt.utility(prompt("TITLE-TASK"))).toBe("TITLE-TASK")
    expect(ClaudeSystemPrompt.utility(prompt())).toContain("text generation helper")
  })
})
