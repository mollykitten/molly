export * as ClaudeSystemPrompt from "./system-prompt.js"

import type { Options } from "@anthropic-ai/claude-agent-sdk"
import type { LanguageModelV3Prompt } from "@ai-sdk/provider"

/**
 * molly: a chat (and its compaction and generate branches) runs on Claude Code's own `claude_code` preset, with the
 * session's system text appended to it. A custom prompt in place of the preset most likely made the subscription count Molly's chats
 * as a third-party app, billed to extra usage instead of the plan (docs/molly/claude-agent.md). The appended text is the
 * session's system parts after every prompt hook: Molly's blocks for the preset (`molly/prompt-blocks.ts`, the blocks the
 * preset does not cover), the role, the instruction files and the skill listing (`../system-parts.ts` takes out what
 * the preset writes itself).
 *
 * Titles and other standalone tasks run on the same preset, with a line that frames the request as a text task and then
 * their own system text, so no request from Molly sends a custom prompt in place of the preset.
 *
 * `snapshot: false` rebuilds the prompt on every request, so an edit to the instructions reaches a resumed Claude session.
 */
export type System = NonNullable<Options["systemPrompt"]>
type Preset = Extract<System, { type: "preset" }>

// The preset is written for a coding session; a title or a summary is a one-shot text task, so it says so first.
const STANDALONE =
  "This request is a standalone text task from Molly, not a coding session: follow the task below and return only the requested output."

function text(prompt: LanguageModelV3Prompt) {
  return prompt
    .filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n\n")
}

function preset(append: string): Preset {
  return append
    ? { type: "preset", preset: "claude_code", snapshot: false, append }
    : { type: "preset", preset: "claude_code", snapshot: false }
}

// A chat's prompt by session, so its branches (compaction, generate) send the same text and reuse the chat's
// prompt cache. Bounded: only recent chats branch.
const chats = new Map<string, System>()
const CHATS = 64

/** The prompt of a chat request: the preset with the session's system text appended. */
export function chat(prompt: LanguageModelV3Prompt, sessionID?: string) {
  const system = preset(text(prompt))
  if (sessionID) {
    chats.delete(sessionID)
    chats.set(sessionID, system)
    if (chats.size > CHATS) chats.delete(chats.keys().next().value!)
  }
  return system
}

/** A branch of a chat sends the chat's prompt when this process has seen it, its own otherwise. */
export function branch(prompt: LanguageModelV3Prompt, sessionID?: string) {
  return (sessionID ? chats.get(sessionID) : undefined) ?? preset(text(prompt))
}

/** Titles and other standalone tasks: the preset with the task framing and their own system text appended. */
export function utility(prompt: LanguageModelV3Prompt) {
  return preset([STANDALONE, text(prompt)].filter(Boolean).join("\n\n"))
}
