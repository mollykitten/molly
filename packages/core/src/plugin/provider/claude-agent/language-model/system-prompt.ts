export * as ClaudeSystemPrompt from "./system-prompt.js"

import type { Options } from "@anthropic-ai/claude-agent-sdk"
import type { LanguageModelV3Prompt } from "@ai-sdk/provider"

/**
 * molly: Claude gets Molly's own system prompt, the same text every other provider gets (the session's system parts
 * after every prompt hook), as a custom prompt instead of Claude Code's `claude_code` preset. One identity layer:
 * the model reads Molly's prompt, not Claude Code's with Molly's added on top.
 *
 * The Claude Code CLI still puts its own one-line Agent SDK identity in front of any custom prompt (the line is built
 * into the CLI binary and is not ours to change); the subscription accepts a custom prompt, as the `utility.jsonl`
 * recording shows. `snapshot: false` rebuilds the prompt on every request, so an edit to the instructions reaches a
 * resumed Claude session.
 */
export type System = NonNullable<Options["systemPrompt"]>

const FALLBACK = "You are a text generation helper. Return only the requested output."

function text(prompt: LanguageModelV3Prompt) {
  return prompt
    .filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n\n")
}

function custom(prompt: string): System {
  return { type: "custom", prompt, snapshot: false }
}

// A chat's prompt by session, so its branches (compaction, generate) send the same text and reuse the chat's
// prompt cache. Bounded: only recent chats branch.
const chats = new Map<string, System>()
const CHATS = 64

/** The prompt of a chat request: the session's own system text. */
export function chat(prompt: LanguageModelV3Prompt, sessionID?: string) {
  const system = custom(text(prompt) || FALLBACK)
  if (sessionID) {
    chats.delete(sessionID)
    chats.set(sessionID, system)
    if (chats.size > CHATS) chats.delete(chats.keys().next().value!)
  }
  return system
}

/** A branch of a chat sends the chat's prompt when this process has seen it, its own otherwise. */
export function branch(prompt: LanguageModelV3Prompt, sessionID?: string) {
  return (sessionID ? chats.get(sessionID) : undefined) ?? custom(text(prompt) || FALLBACK)
}

/** Titles and other standalone tasks: their own system text, as a plain string. */
export function utility(prompt: LanguageModelV3Prompt) {
  return text(prompt) || FALLBACK
}
