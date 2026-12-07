export * as ToolNames from "./names.js"

import { createHash } from "node:crypto"
import type { LanguageModelV3FunctionTool } from "@ai-sdk/provider"

// molly: the in-process tool server is named `molly`, so Claude reads Molly's tools as `mcp__molly__<tool>`.
export const SERVER = "molly"
export const PREFIX = `mcp__${SERVER}__`

export function short(name: string) {
  const limit = 64 - PREFIX.length
  if (name.length <= limit && /^[a-zA-Z0-9_-]+$/.test(name)) return name
  const hash = createHash("sha256").update(name).digest("hex").slice(0, 10)
  return name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, limit - 11) + "_" + hash
}

// Undefined for a tool we did not offer. Claude Code answers those calls itself, without our hooks or server.
// molly: that includes the old `mcp__opencode__` names a resumed chat may still try. No server has that name any more,
// so Claude Code answers "no such tool"; running the tool here as well would run it twice.
export function original(name: string, tools: readonly LanguageModelV3FunctionTool[]) {
  return tools.find((tool) => PREFIX + short(tool.name) === name)?.name
}

// Claude Code cuts each MCP tool description at this many characters.
export const DESCRIPTION_LIMIT = 2048
// One agent's line in the short list, so every agent fits under the cut.
const AGENT_LINE = 110

export function description(tool: LanguageModelV3FunctionTool) {
  const text = tool.description ?? ""
  if (text.length <= DESCRIPTION_LIMIT) return text
  return cut(tool.name === "subagent" ? subagent(text) : text)
}

/**
 * molly: the `subagent` description is long and its list of agents comes last, so a plain cut loses agents. For
 * Claude it is rebuilt: what the tool does, the agents, how a call runs (it does not block), the parameters, then the
 * rest. The tool's own text keeps every word; the agents get the room that is left, one short line each, and the ones
 * that do not fit are still named by id.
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
  const own = [lead, ...ordered, ...rest].filter(Boolean)
  if (!agents.length) return own.join("\n\n")
  const room = DESCRIPTION_LIMIT - own.join("\n\n").length - 2
  // Text that is not Molly's and too long to leave the agents room: the agents go first and the rest may be cut.
  if (room < LIST_HEADER.length + agents.length * AGENT_MIN)
    return [agentList(agents, AGENT_LINE), lead, ...ordered, ...rest].filter(Boolean).join("\n\n")
  return [lead, agentList(agents, room), ...ordered, ...rest].filter(Boolean).join("\n\n")
}

const LIST_HEADER = "Available subagents (pass the id as `agent`):"
// The shortest line an agent gets before the ones that do not fit are named by id only.
const AGENT_MIN = 48

/**
 * The agents in at most `room` characters: every agent on one line, as long as the room allows (up to `AGENT_LINE`),
 * and when even short lines do not fit, the ones that are left are named by id.
 */
function agentList(agents: readonly string[], room: number) {
  const width = Math.min(AGENT_LINE, Math.floor((room - LIST_HEADER.length) / agents.length) - 1)
  const lines = [LIST_HEADER]
  const id = (line: string) => line.slice(2).split(":")[0]!.trim()
  for (const [index, agent] of agents.entries()) {
    const line = clip(agent, Math.max(width, AGENT_MIN))
    const others = agents.slice(index + 1).map(id)
    const tail = others.length ? `\n- also: ${others.join(", ")}` : ""
    if (lines.join("\n").length + 1 + line.length + tail.length > room) {
      lines.push(`- also: ${agents.slice(index).map(id).join(", ")}`)
      break
    }
    lines.push(line)
  }
  return lines.join("\n")
}

// Not a silent cut: the model is told the text stops early. Molly's own descriptions all fit (prompt-layers.test.ts).
const CUT = "\n[Cut at the 2048-character limit for tool descriptions.]"
function cut(text: string) {
  return text.length <= DESCRIPTION_LIMIT ? text : text.slice(0, DESCRIPTION_LIMIT - CUT.length) + CUT
}

function clip(line: string, width = AGENT_LINE) {
  if (line.length <= width) return line
  const cut = line.slice(0, width - 1)
  return cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:.(]+$/, "") + "…"
}
