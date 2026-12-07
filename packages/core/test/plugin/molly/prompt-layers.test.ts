import { afterEach, beforeEach, describe, expect } from "bun:test"
import { Effect } from "effect"
import { TeamRoles } from "@molly/plugin-team/roles"
import { MollyHome } from "@opencode/core/plugin/molly/home"
import { ClaudeSystemPrompt } from "@opencode/core/plugin/provider/claude-agent/language-model/system-prompt"
import { ToolNames } from "@opencode/core/plugin/provider/claude-agent/tools/names"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { testEffect } from "../../lib/effect"
import { PluginTestLayer } from "../fixture"
import { SAMPLE_USER_INSTRUCTIONS, build, dump, host, systemText } from "./prompt-stand"

/**
 * The whole system prompt of Molly's default agent, as a normal provider (OpenRouter) and as the Claude Agent provider
 * receive it, with the user's own instructions written the way a Claude Code user writes them. The snapshots are the
 * texts themselves; the checks below say what must never be in them.
 *
 * `MOLLY_PROMPT_DUMP=<dir> bun run test prompt-layers` writes both prompts with their tool descriptions for reading.
 */

const it = testEffect(PluginTestLayer)

/** Words that belong to another harness, or rules Molly does not keep. Checked in Molly's own text only. */
const FORBIDDEN = [/Claude Code/, /\bterminal\b/i, /`(Edit|Read|Write|Bash)`/, /\/fast\b/, /\beasel\b/i, /they\/them/]

/** "OpenCode" only where it names the engine or an upstream service, never Molly herself. */
const OPENCODE_ALLOWED = [
  /\bOpenCode (Console|Zen|Go)\b/g,
  /\bOpenCode engine\b/g,
  /\bbuilt on OpenCode\b/g,
  /\bnot OpenCode\b/g,
]

/** The user's own block (their words and the note on reading them) is theirs, so it may name another harness. */
function own(text: string) {
  const start = text.indexOf("# The user's own instructions")
  if (start === -1) return text
  const end = text.indexOf("tell the user when it is missing.", start)
  return text.slice(0, start) + text.slice(end + "tell the user when it is missing.".length)
}

function problems(text: string) {
  const mine = own(text)
  const found = FORBIDDEN.flatMap((pattern) => {
    const match = pattern.exec(mine)
    return match ? [`forbidden ${pattern}: …${mine.slice(Math.max(0, match.index - 40), match.index + 40)}…`] : []
  })
  const named = OPENCODE_ALLOWED.reduce((acc, pattern) => acc.replace(pattern, ""), mine)
  for (const match of named.matchAll(/.{0,40}\bOpenCode\b.{0,40}/g)) found.push(`OpenCode as a name: …${match[0]}…`)
  // Two blocks glued together: a heading or a closing tag that does not start its own line.
  for (const match of mine.matchAll(/.{0,40}[^\s`(#]#{1,3} [A-Z].{0,20}/g)) found.push(`glued heading: …${match[0]}…`)
  for (const match of mine.matchAll(/.{0,40}<\/[a-z_]+>[^\s].{0,20}/g)) found.push(`glued tag: …${match[0]}…`)
  return found
}

/** Stable text for a snapshot: the isolated home of this run becomes `$MOLLY_HOME`. */
const stable = (text: string) => text.replaceAll(MollyHome.dir(), "$MOLLY_HOME")

function claudePrompt(event: SessionHooks["context"]) {
  const system = ClaudeSystemPrompt.chat([{ role: "system", content: systemText(event) }])
  if (typeof system !== "object" || Array.isArray(system) || system.type !== "custom")
    throw new Error("not a custom prompt")
  return String(system.prompt)
}

const claudeTools = (event: SessionHooks["context"]) =>
  Object.entries(event.tools).map(
    ([name, tool]) =>
      [
        ToolNames.PREFIX + ToolNames.short(name),
        ToolNames.description({ type: "function", name, description: tool.description, inputSchema: {} }),
      ] as const,
  )

describe("prompt layers", () => {
  beforeEach(() => {
    process.env.OPENCODE_BRAND = "molly"
  })
  afterEach(() => {
    delete process.env.OPENCODE_BRAND
  })

  it.effect("a normal provider gets Molly's prompt, clean and with the whole team", () =>
    Effect.gen(function* () {
      const agents = yield* host()
      const event = yield* build({
        agents,
        providerID: "openrouter",
        modelID: "anthropic/claude-sonnet-4.5",
        user: SAMPLE_USER_INSTRUCTIONS,
      })
      const system = systemText(event)
      const tools = Object.entries(event.tools).map(([name, tool]) => [name, tool.description ?? ""] as const)
      dump("openrouter.txt", [["system", system], ...tools.map(([name, text]) => [`tool ${name}`, text] as const)])

      expect(problems(system)).toEqual([])
      for (const [name, text] of tools) expect(problems(text), name).toEqual([])
      for (const id of TeamRoles.team) expect(system, id).toContain(`- ${id}: `)
      const subagent = event.tools.subagent?.description ?? ""
      for (const id of TeamRoles.team) expect(subagent, id).toContain(`- ${id}: `)
      expect(system).toContain('<user_instructions source="')
      expect(system).toContain("</user_instructions>")
      expect(stable(system)).toMatchSnapshot()
    }),
  )

  it.effect("the Claude Agent provider gets the same prompt as a custom prompt, and every role under the cut", () =>
    Effect.gen(function* () {
      const agents = yield* host()
      const event = yield* build({
        agents,
        providerID: "claude-agent",
        modelID: "claude-sonnet-4-5",
        user: SAMPLE_USER_INSTRUCTIONS,
      })
      const open = yield* build({
        agents,
        providerID: "openrouter",
        modelID: "anthropic/claude-sonnet-4.5",
        user: SAMPLE_USER_INSTRUCTIONS,
      })
      const prompt = claudePrompt(event)
      const tools = claudeTools(event)
      dump("claude-agent.txt", [
        ["system (custom prompt; the claude program adds its own one-line Agent SDK identity in front)", prompt],
        ...tools.map(([name, text]) => [`tool ${name}`, text] as const),
      ])

      // One identity layer: the very text a normal provider gets, but for the block that names the model.
      const model = (text: string) => text.replace(/# Your Model\n(- .*\n?)+/, "# Your Model\n")
      expect(model(prompt)).toBe(model(systemText(open)))
      expect(prompt).toContain("- Provider ID: claude-agent")
      expect(prompt).toStartWith("# Who you are\n\nYou are Molly")
      expect(problems(prompt)).toEqual([])
      for (const [name, text] of tools) expect(problems(text), name).toEqual([])
      for (const [name] of tools) expect(name).toStartWith("mcp__molly__")
      const subagent = tools.find(([name]) => name === "mcp__molly__subagent")?.[1] ?? ""
      expect(subagent.length).toBeLessThanOrEqual(ToolNames.DESCRIPTION_LIMIT)
      for (const id of TeamRoles.team) expect(subagent, id).toContain(`- ${id}:`)
      expect(subagent).toContain("does not block")
      expect(stable(prompt)).toMatchSnapshot()
    }),
  )
})
