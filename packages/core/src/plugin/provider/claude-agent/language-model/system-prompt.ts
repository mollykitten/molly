export * as ClaudeSystemPrompt from "./system-prompt.js"

import type { Options } from "@anthropic-ai/claude-agent-sdk"
import type { LanguageModelV3Prompt } from "@ai-sdk/provider"

export const AGENT_OPTION = "claudeCodeAgent"
export const INSTRUCTIONS_OPTION = "claudeCodeInstructions"
// molly: its short overlay (plugin/molly/prompts/claude-agent.md), added after Claude Code's own prompt.
export const OVERLAY_OPTION = "claudeCodeOverlay"

const primary = {
  type: "preset",
  preset: "claude_code",
  // Agent changes must take effect when a process resumes the same native session.
  snapshot: false,
  append:
    "<runtime_info>You are running in Molly, the desktop agent harness by kitten.software, through the Claude Code harness. In Molly the user knows you as Molly. Mention this only when asked.</runtime_info>",
} satisfies Options["systemPrompt"]

export function make(role?: string, instructions?: string, overlay?: string) {
  const blocks = [primary.append]
  // Claude Code's own prompt stays: this is ordinary Claude Code usage, tuned for its tools. molly's overlay is short and
  // only adds what does not clash with it, so it does not rename the identity or restate tool rules.
  if (overlay) blocks.push(overlay)
  if (role) blocks.push("# Agent role (from Molly)\n" + role)
  if (instructions) blocks.push(instructions)
  return { ...primary, append: blocks.join("\n\n") }
}

export function utility(prompt: LanguageModelV3Prompt) {
  const blocks = prompt.filter((message) => message.role === "system").map((message) => message.content)
  return blocks.join("\n\n") || "You are a text generation helper. Return only the requested output."
}
