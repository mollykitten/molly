export * as ToolNames from "./names.js"

import { createHash } from "node:crypto"
import type { LanguageModelV3FunctionTool } from "@ai-sdk/provider"

// molly: the in-process tool server is named `molly`, so Claude reads Molly's tools as `mcp__molly__<tool>`.
export const SERVER = "molly"
export const PREFIX = `mcp__${SERVER}__`
// The name before molly renamed the server. Chats saved then still have it in their history.
export const LEGACY_PREFIX = "mcp__opencode__"

export function short(name: string) {
  const limit = 64 - PREFIX.length
  if (name.length <= limit && /^[a-zA-Z0-9_-]+$/.test(name)) return name
  const hash = createHash("sha256").update(name).digest("hex").slice(0, 10)
  return name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, limit - 11) + "_" + hash
}

// Undefined for a tool we did not offer. Claude Code answers those calls itself, without our hooks or server.
export function original(name: string, tools: readonly LanguageModelV3FunctionTool[]) {
  const bare = name.startsWith(PREFIX)
    ? name.slice(PREFIX.length)
    : name.startsWith(LEGACY_PREFIX)
      ? name.slice(LEGACY_PREFIX.length)
      : undefined
  if (bare === undefined) return undefined
  return tools.find((tool) => short(tool.name) === bare)?.name
}

// Claude Code cuts each MCP tool description at this many characters.
export const DESCRIPTION_LIMIT = 2048
// One agent's line in the short list, so every agent fits under the cut.
const AGENT_LINE = 110

export function description(tool: LanguageModelV3FunctionTool) {
  const text = tool.description ?? ""
  if (tool.name !== "subagent" || text.length <= DESCRIPTION_LIMIT) return text.slice(0, DESCRIPTION_LIMIT)
  return subagent(text).slice(0, DESCRIPTION_LIMIT)
}

/**
 * molly: the `subagent` description is long and its list of agents comes last, so a plain cut loses agents. For
 * Claude it is reordered: what the tool does, every agent on one short line, how a call runs (it does not block), the
 * parameters, then the rest, which may be cut.
 */
function subagent(text: string) {
  const at = text.indexOf("Available subagents:")
  const body = at === -1 ? text : text.slice(0, at)
  const agents =
    at === -1
      ? []
      : text
          .slice(at)
          .split("\n")
          .slice(1)
          .filter((line) => line.startsWith("- "))
  const parts = body.split(/\n(?=### )/)
  const lead = parts[0]!.trim()
  const sections = parts.slice(1).map((part) => part.trim())
  const first = (title: string) => sections.filter((section) => section.startsWith(`### ${title}`))
  const ordered = [...first("How it runs"), ...first("Parameters")]
  const rest = sections.filter((section) => !ordered.includes(section))
  const list = agents.length
    ? ["Available subagents (pass the id as `agent`):", ...agents.map(clip)].join("\n")
    : undefined
  // A lead too long to leave room for the list goes after it.
  const head = list && lead.length + list.length + 2 > DESCRIPTION_LIMIT ? [list, lead] : [lead, list]
  return [...head, ...ordered, ...rest].filter(Boolean).join("\n\n")
}

function clip(line: string) {
  if (line.length <= AGENT_LINE) return line
  const cut = line.slice(0, AGENT_LINE - 1)
  return cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:.(]+$/, "") + "…"
}
