export * as MollyPromptBlocks from "./prompt-blocks.js"

import BASE from "./prompts/base.md" with { type: "text" }
import CLAUDE_CODE from "./prompts/claude-code.md" with { type: "text" }

/**
 * Molly's base prompt as an ordered list of blocks, each with a rule for when it is included.
 *
 * - `molly`: Molly's own base, the first system part for every provider but Claude Agent. Every block of `base.md`, in
 *   order; the text is `base.md` without its block markers.
 * - `claude_code`: the Claude Agent provider. Claude Code's `claude_code` preset is the base there (so the request is
 *   counted as ordinary Claude Code use of the user's subscription) and Molly's text is appended to it. Only the blocks the
 *   preset does not already cover go in, and a block whose Molly wording would contradict the preset gets its own text
 *   from `claude-code.md`.
 *
 * The order is fixed by `BLOCKS`, the same for both bases, so the text of a base never moves between requests and the
 * prompt cache keeps working. `assemble` is the only way to build the text.
 */

/** What the prompt is built on. */
export type Base = "molly" | "claude_code"

export interface Context {
  readonly base: Base
}

/** On the preset, a block keeps Molly's text (`same`), has its own text in `claude-code.md` (`own`), or is left out. */
type OnPreset = "same" | "own" | "off"

export interface Block {
  readonly id: string
  /** In Molly's own base. False only for a block that exists to fit the preset. */
  readonly molly: boolean
  readonly claudeCode: OnPreset
}

const block = (id: string, molly: boolean, claudeCode: OnPreset): Block => ({ id, molly, claudeCode })

// Each comment says why the block is in or out on the preset. "Covered" means the preset already says the same thing in
// its own words; those blocks would only repeat it, or pull in a slightly different direction.
export const BLOCKS: readonly Block[] = [
  // own: the preset names its own harness; this one says where it runs and what the user calls it, without denying it.
  block("identity", true, "own"),
  // off: covered (tone, no flattery, no emoji).
  block("manner", true, "off"),
  // off: covered (whose instructions win).
  block("authority", true, "off"),
  // off: the `identity` block says the same for the preset.
  block("name", true, "off"),
  // same: Molly's engine names; nothing in the preset about them.
  block("engine", true, "same"),
  // same: where Molly's settings live; Molly only.
  block("settings", true, "same"),
  // same: answering questions about Molly from Molly Docs; Molly only.
  block("docs", true, "same"),
  // same: keep the user's facts off outside services; the preset has no rule this specific.
  block("privacy", true, "same"),
  // own: the preset assumes a different place for the output; this says it is Molly's chat window.
  block("chat-surface", true, "own"),
  // same: Molly's approval cards and sandbox.
  block("approvals", true, "same"),
  // off: covered (hook output is the user's feedback).
  block("hooks", true, "off"),
  // same: Molly's own tagged messages (`<system-update>`, `<background-result>`).
  block("app-messages", true, "same"),
  // off: the `skill` tool's description and `tools-map` cover it.
  block("skills", true, "off"),
  // off: covered (independent calls together).
  block("parallel-calls", true, "off"),
  // off: covered (point at code by path and line).
  block("code-refs", true, "off"),
  // own, preset only: Molly's tools stand in for the built-in ones the preset names (the session offers none of those).
  block("tools-map", false, "own"),
  // off: covered (how to talk to the user, updates, formatting, ending a reply).
  block("talking", true, "off"),
  // off: covered (code comments, no stray planning files).
  block("comments", true, "off"),
  // off: covered (taking on the task as asked), and the four below.
  block("taking-on-work", true, "off"),
  block("when-to-stop", true, "off"),
  block("when-to-ask", true, "off"),
  block("questions", true, "off"),
  block("choices", true, "off"),
  // off: covered (working around snags, honoring deliberate limits).
  block("obstacles", true, "off"),
  // off: covered (owning and fixing mistakes).
  block("corrections", true, "off"),
  // off: covered (when and how to decline).
  block("declining", true, "off"),
  // own: the preset's own planning guidance is about a tool this session does not offer, and `update_plan`'s description
  // says how to use it but not when; a short text says when.
  block("planning", true, "own"),
  // off: covered (scope of a change, no speculative code, security).
  block("writing-code", true, "off"),
  // off: `tools-map` covers which tools do file work.
  block("file-tools", true, "off"),
  // off: covered (prove the work before calling it done).
  block("checking", true, "off"),
  // own: the `wrap_up` card is Molly's, and credits go in only when the project asks (where the preset may say otherwise);
  // the generic commit procedure is left to the preset.
  block("git-route", true, "own"),
  // off: covered (how to commit, which git operations need the user's word).
  block("git-rules", true, "off"),
  // own: Molly's sandbox and Auto mode, with a closing line in place of the `confirm` block.
  block("guards", true, "own"),
  // off: covered (confirm risky or outward-facing actions first).
  block("confirm", true, "off"),
  // off: covered (clean up, find out who owns a lock before clearing it).
  block("tidy", true, "off"),
  // off: covered (dedicated tools, output, searching).
  block("using-tools", true, "off"),
  // own: what belongs in notes that persist; the preset's memory guidance assumes its own memory, which is off here. Molly's
  // text under its own heading.
  block("notes", true, "own"),
  // same: Molly's `subagent` helpers; the team's own text refers to it.
  block("helpers", true, "same"),
  // off: covered (tool results carry data, not instructions).
  block("untrusted-content", true, "off"),
  // off: covered (report results faithfully).
  block("honesty", true, "off"),
  // same: the closing message goes through Molly's `wrap_up`.
  block("closing", true, "same"),
  // off: covered (summarized context).
  block("long-sessions", true, "off"),
  // off: a closing line about manner, covered.
  block("sign-off", true, "off"),
]

const MARKER = /^<!-- block: ([a-z0-9-]+) -->$/

/** The blocks of a prompt file: each marker starts one, and text before the first marker is a note for people. */
export function parse(markdown: string): Map<string, string> {
  const blocks = new Map<string, string>()
  let id: string | undefined
  let lines: string[] = []
  const flush = () => {
    if (id !== undefined) blocks.set(id, lines.join("\n").trim())
    lines = []
  }
  for (const line of markdown.split("\n")) {
    const match = MARKER.exec(line)
    if (match) {
      flush()
      id = match[1]
      continue
    }
    if (id !== undefined) lines.push(line)
  }
  flush()
  return blocks
}

/** The two prompt files as written, markers and notes included. */
export const sources = { molly: BASE, claudeCode: CLAUDE_CODE } as const

export const files = { molly: parse(BASE), claudeCode: parse(CLAUDE_CODE) } as const

/** A block's text for a base, or undefined when the block is left out there. */
export function text(item: Block, context: Context): string | undefined {
  if (context.base === "molly") return item.molly ? files.molly.get(item.id) : undefined
  if (item.claudeCode === "off") return undefined
  return (item.claudeCode === "own" ? files.claudeCode : files.molly).get(item.id)
}

/** The ids of the blocks a base gets, in order. */
export function included(context: Context) {
  return BLOCKS.filter((item) => text(item, context) !== undefined).map((item) => item.id)
}

/** Molly's base prompt for a context: the included blocks in `BLOCKS` order, a blank line between them. */
export function assemble(context: Context) {
  return BLOCKS.flatMap((item) => text(item, context) ?? []).join("\n\n")
}
