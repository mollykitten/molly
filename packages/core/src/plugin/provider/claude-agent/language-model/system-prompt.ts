export * as ClaudeSystemPrompt from "./system-prompt.js"

import type { Options } from "@anthropic-ai/claude-agent-sdk"
import type { LanguageModelV3Prompt } from "@ai-sdk/provider"

export const AGENT_OPTION = "claudeCodeAgent"
export const INSTRUCTIONS_OPTION = "claudeCodeInstructions"
// molly: its base prompt (plugin/molly/prompts/base.md), which stands in for the OpenCode base prompt Claude Code replaces.
export const BASE_OPTION = "claudeCodeBase"

const primary = {
  type: "preset",
  preset: "claude_code",
  // Agent changes must take effect when a process resumes the same native session.
  snapshot: false,
  append:
    "<runtime_info>You are running in OpenCode through the Claude Code harness. Mention this only when asked.</runtime_info>",
} satisfies Options["systemPrompt"]

export function make(role?: string, instructions?: string, base?: string) {
  const blocks = [primary.append]
  // The preset's identity line stays, because the subscription login expects Claude Code's own prompt. molly's text goes
  // after it and says it wins, so the model behaves as Molly while the harness underneath is still Claude Code.
  if (base)
    blocks.push(
      "# Who you are in this session (from Molly)\nThis section replaces any conflicting identity or tool guidance above. Your tools are the `opencode` MCP tools you were given; Claude Code's own built-in tools are not available.\n\n" +
        base,
    )
  if (role) blocks.push("# Agent role (from OpenCode)\n" + role)
  if (instructions) blocks.push(instructions)
  return { ...primary, append: blocks.join("\n\n") }
}

export function utility(prompt: LanguageModelV3Prompt) {
  const blocks = prompt.filter((message) => message.role === "system").map((message) => message.content)
  return blocks.join("\n\n") || "You are a text generation helper. Return only the requested output."
}
