import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { DateTime, Effect } from "effect"
import { Location } from "@opencode/core/location"
import { Global } from "@opencode/util/global"
import { TeamRoles } from "@molly/plugin-team/roles"
import { description as sessionDescriptions } from "@molly/plugin-team/sessions"
import { CodeModeTool } from "@opencode/core/codemode/tool"
import { WRAP_UP_DESCRIPTION } from "@opencode/core/plugin/molly/git"
import { MollyPromptPlugin } from "@opencode/core/plugin/molly/prompt"
import { MollyPromptBlocks } from "@opencode/core/plugin/molly/prompt-blocks"
import { description as docsDescription } from "@opencode/core/plugin/molly/docs"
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
 * texts themselves (for Claude Agent, the text appended to Claude Code's preset); the checks below say what must never
 * be in them.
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

function problems(text: string, forbidden = FORBIDDEN) {
  const mine = own(text)
  const found = forbidden.flatMap((pattern) => {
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

/**
 * What core/date and core/environment put in the prompt for this run, and a stable text for a snapshot: the isolated
 * home, folders, platform and date of this run become `$MOLLY_HOME`, `$WORKDIR`, `$PROJECT`, `$TMP`, `$PLATFORM`, `$DATE`.
 */
const environment = Effect.gen(function* () {
  const location = yield* Location.Service
  const global = yield* Global.Service
  const date = (yield* DateTime.nowAsDate).toDateString()
  const facts = {
    date: `Today's date: ${date}`,
    directory: `  Working directory: ${location.directory}`,
    platform: `  Platform: ${process.platform}`,
  }
  // Longest first: one folder may start with another (the temporary folder and the working directory often do).
  const names = [
    [MollyHome.dir(), "$MOLLY_HOME"],
    [location.directory, "$WORKDIR"],
    [location.project.directory, "$PROJECT"],
    [global.tmp, "$TMP"],
  ].toSorted(([a], [b]) => b!.length - a!.length)
  const stable = (text: string) =>
    names
      .reduce((acc, [path, name]) => acc.replaceAll(path!, name!), text)
      .replaceAll(facts.date, "Today's date: $DATE")
      .replaceAll(facts.platform, "  Platform: $PLATFORM")
  return { facts, stable }
})

/** What Claude Agent appends to Claude Code's preset. */
function claudeAppend(event: SessionHooks["context"]) {
  const system = ClaudeSystemPrompt.chat([{ role: "system", content: systemText(event) }])
  if (typeof system !== "object" || Array.isArray(system) || system.type !== "preset") throw new Error("not the preset")
  expect(system).toMatchObject({ preset: "claude_code", snapshot: false })
  return String(system.append)
}

/** On the preset Molly's text may name Claude Code, which is the harness there, but only in the identity block. */
const FORBIDDEN_ON_PRESET = FORBIDDEN.filter((pattern) => pattern.source !== "Claude Code")

/** A block's text on a base. */
const blockText = (id: string, base: MollyPromptBlocks.Base) =>
  MollyPromptBlocks.text(MollyPromptBlocks.BLOCKS.find((item) => item.id === id)!, { base })!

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

      const { stable } = yield* environment
      // Molly's own base: every block of base.md, in order.
      expect(system).toStartWith(MollyPromptBlocks.assemble({ base: "molly" }) + "\n\n")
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

  it.effect("the Claude Agent provider appends only Molly's blocks for the preset, and every role fits under the cut", () =>
    Effect.gen(function* () {
      const agents = yield* host()
      const event = yield* build({
        agents,
        providerID: "claude-agent",
        modelID: "claude-sonnet-4-5",
        user: SAMPLE_USER_INSTRUCTIONS,
      })
      const append = claudeAppend(event)
      const tools = claudeTools(event)
      dump("claude-agent.txt", [
        ["system (appended to Claude Code's claude_code preset)", append],
        ...tools.map(([name, text]) => [`tool ${name}`, text] as const),
      ])

      // Molly's blocks for the preset come first, in their fixed order, then the parts every provider gets.
      expect(append).toStartWith(MollyPromptBlocks.assemble({ base: "claude_code" }) + "\n\n")
      expect(append).toStartWith("# Working inside Molly\n\nYou work as Molly")
      for (const id of MollyPromptBlocks.included({ base: "claude_code" }))
        expect(append, id).toContain(blockText(id, "claude_code"))
      // A block the preset covers is left out: not even its opening line is there.
      for (const item of MollyPromptBlocks.BLOCKS.filter((item) => item.claudeCode === "off")) {
        const opening = blockText(item.id, "molly")
          .split("\n")
          .find((line) => line.trim())!
        expect(append, item.id).not.toContain(opening)
      }
      expect(append).toContain("- Provider ID: claude-agent")
      expect(append).toContain("<user_instructions")
      for (const id of TeamRoles.team) expect(append, id).toContain(`- ${id}: `)
      // Claude Code writes the date and the environment itself, so Molly's copies stay out.
      const { facts, stable } = yield* environment
      for (const [name, fact] of Object.entries(facts)) expect(append, name).not.toContain(fact.trim())
      expect(append).not.toContain("<env>")
      expect(problems(append, FORBIDDEN_ON_PRESET)).toEqual([])
      expect(own(append).match(/Claude Code/g)).toHaveLength(1)
      for (const [name, text] of tools) expect(problems(text), name).toEqual([])
      for (const [name] of tools) expect(name).toStartWith("mcp__molly__")
      const subagent = tools.find(([name]) => name === "mcp__molly__subagent")?.[1] ?? ""
      expect(subagent.length).toBeLessThanOrEqual(ToolNames.DESCRIPTION_LIMIT)
      for (const id of TeamRoles.team) expect(subagent, id).toContain(`- ${id}:`)
      expect(subagent).toContain("does not block")
      expect(stable(append)).toMatchSnapshot()
    }),
  )

  // The model optimizers write a whole agent prompt into the first part for a Claude model. On the preset it must not
  // reach the appended text, also where Molly's prompt does not replace it (a generate branch, or Molly's prompts off).
  it.effect("on the preset no stock or optimizer base prompt is appended, whatever the request kind", () =>
    Effect.gen(function* () {
      const agents = yield* host()
      const input = { agents, providerID: "claude-agent", modelID: "claude-sonnet-4-5" }
      expect((yield* build({ ...input, kind: "generate" })).system[0]?.text).toBe("")
      const compaction = yield* build({ ...input, kind: "compaction" })
      expect(compaction.system[0]?.text).toBe(MollyPromptPlugin.texts.compaction.trimEnd())
      const before = process.env.MOLLY_PROMPT
      process.env.MOLLY_PROMPT = "0"
      try {
        expect((yield* build(input)).system[0]?.text).toBe("")
      } finally {
        if (before === undefined) delete process.env.MOLLY_PROMPT
        else process.env.MOLLY_PROMPT = before
      }
      // Another provider keeps its base on every kind, as before.
      const other = yield* build({
        ...input,
        providerID: "openrouter",
        modelID: "anthropic/claude-sonnet-4.5",
        kind: "generate",
      })
      expect(other.system[0]?.text.length).toBeGreaterThan(0)
    }),
  )

  test("no tool description is cut at Claude's 2048-character limit", () => {
    // Every description Molly writes herself; the subagent's is the one that may be cut, and only in its agent list.
    const own: (readonly [string, string])[] = [
      ...[...MollyPromptPlugin.toolSections].filter(([name]) => name !== "subagent"),
      ["wrap_up", WRAP_UP_DESCRIPTION],
      ["execute", CodeModeTool.description(false)],
      ["execute (full)", CodeModeTool.description(true)],
      ["molly_docs", docsDescription],
      ...Object.entries(sessionDescriptions).map(([name, text]) => [`session_${name}`, text] as const),
    ]
    expect(own.map(([name]) => name)).toContain("shell")
    for (const [name, text] of own) {
      expect(text.length, name).toBeLessThanOrEqual(ToolNames.DESCRIPTION_LIMIT)
      expect(ToolNames.description({ type: "function", name, description: text, inputSchema: {} }), name).toBe(text)
    }
    // The subagent's own text survives whole; only the list of agents may lose its tail.
    const subagent = MollyPromptPlugin.toolSections.get("subagent") ?? ""
    const agents = Array.from({ length: 40 }, (_, i) => `- agent-${i}: ${"a long summary of what this agent does ".repeat(3)}`)
    const long = `${subagent}\n\nAvailable subagents:\n${agents.join("\n")}`
    const cut = ToolNames.description({ type: "function", name: "subagent", description: long, inputSchema: {} })
    expect(cut.length).toBeLessThanOrEqual(ToolNames.DESCRIPTION_LIMIT)
    for (const line of subagent.split("\n").filter((line) => line.trim())) expect(cut, line).toContain(line)
  })
})
