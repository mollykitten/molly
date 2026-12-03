import { afterEach, describe, expect, test } from "bun:test"
import { SystemPart } from "@opencode/ai/effect"
import { Agent } from "@opencode/core/agent"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { MollyPromptPlugin } from "@opencode/core/plugin/molly/prompt"
import { OptimizePlugin } from "@opencode/core/plugin/optimize"
import { Provider } from "@opencode/core/provider"
import { name as edit } from "@opencode/core/tool/plugin/edit"
import { name as glob } from "@opencode/core/tool/plugin/glob"
import { name as grep } from "@opencode/core/tool/plugin/grep"
import { name as question } from "@opencode/core/tool/plugin/question"
import { name as read } from "@opencode/core/tool/plugin/read"
import { name as shell } from "@opencode/core/tool/plugin/shell"
import { name as skill } from "@opencode/core/tool/plugin/skill"
import { name as subagent } from "@opencode/core/tool/plugin/subagent"
import { name as webfetch } from "@opencode/core/tool/plugin/webfetch"
import { name as websearch } from "@opencode/core/tool/plugin/websearch"
import { name as write } from "@opencode/core/tool/plugin/write"
import { TeamRoles } from "@opencode/plugin-team/roles"
import { Session } from "@opencode/core/session"
import { SessionSystemPrompt } from "@opencode/core/session/system-prompt"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Model } from "@opencode/schema/model"
import { Effect } from "effect"
import { testEffect } from "../../lib/effect"
import { PluginTestLayer } from "../fixture"

const { base: BASE, compaction: COMPACTION, tools: TOOLS, claudeAgent: CLAUDE_AGENT } = MollyPromptPlugin.texts

const it = testEffect(PluginTestLayer)
const stock = SessionSystemPrompt.make([])
const tools = ["shell", "read", "grep", "glob", "edit", "write", "subagent"]

const context = (agent: string, model = "claude-sonnet-4"): SessionHooks["context"] => ({
  sessionID: Session.ID.make("ses_molly_prompt"),
  agent: Agent.ID.make(agent),
  model: Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make(model) }),
  system: [SystemPart.make(stock), SystemPart.make("Project instructions")],
  messages: [],
  tools: Object.fromEntries(
    tools.map((name) => [name, { description: `stock ${name}`, input: { type: "object" } }]),
  ) as SessionHooks["context"]["tools"],
  options: {},
})

// What the server does at start: the model optimizers register first, molly's prompt after them.
const host = Effect.gen(function* () {
  const agents = yield* Agent.Service
  const plugins = yield* Plugin.Service
  const catalog = yield* Provider.Service
  yield* catalog.transform((editor) =>
    editor.models.update(Provider.ID.make("test"), Model.ID.make("claude-sonnet-4"), () => {}),
  )
  yield* agents.transform((editor) => {
    editor.update(Agent.ID.make("build"), () => {})
    // molly's role agents set `instructions`, not `system`.
    editor.update(Agent.ID.make("brain"), (agent) => {
      agent.instructions = "You are the brain."
    })
    editor.update(Agent.ID.make("custom"), (agent) => {
      agent.system = "You are a custom agent."
    })
  })
  const pluginHost = yield* PluginHost.make(plugins, "test")
  yield* Effect.forEach([...OptimizePlugin.Plugins, MollyPromptPlugin.Plugin], (plugin) => plugin.effect(pluginHost), {
    discard: true,
  })
})

const rendered = (event: SessionHooks["context"]) =>
  SessionSystemPrompt.render(BASE.trimEnd(), Object.keys(event.tools))

describe("MollyPromptPlugin", () => {
  afterEach(() => {
    delete process.env.MOLLY_PROMPT
  })

  it.effect("replaces the base prompt of an agent without its own system, even after a model optimizer", () =>
    Effect.gen(function* () {
      const hooks = yield* PluginHooks.Service
      yield* host
      for (const agent of ["build", "brain"]) {
        const event = context(agent)
        yield* hooks.trigger("session", "context", event)
        expect(event.system.map((part) => part.text)).toEqual([rendered(event), "Project instructions"])
        expect(event.system[0]?.text).not.toContain("${OPENCODE_TOOL_GUIDANCE}")
      }
    }),
  )

  it.effect("leaves an agent that has its own system alone, but still gives its tools molly's descriptions", () =>
    Effect.gen(function* () {
      const hooks = yield* PluginHooks.Service
      yield* host
      const event = context("custom")
      const before = event.system[0]?.text
      yield* hooks.trigger("session", "context", event)
      expect(event.system[0]?.text).toBe(before!)
      expect(event.system[0]?.text).not.toBe(rendered(event))
      expect(event.tools.shell?.description).toBe(MollyPromptPlugin.toolSections.get("shell")!)
    }),
  )

  it.effect("overrides exactly the tools that have a section, and only those", () =>
    Effect.gen(function* () {
      const hooks = yield* PluginHooks.Service
      yield* host
      const event = context("build")
      event.tools.unlisted = { description: "stock unlisted", input: { type: "object" } }
      yield* hooks.trigger("session", "context", event)
      for (const name of tools) expect(event.tools[name]?.description).toBe(MollyPromptPlugin.toolSections.get(name)!)
      expect(event.tools.unlisted?.description).toBe("stock unlisted")
      expect([...MollyPromptPlugin.toolSections.keys()]).toContain("shell")
    }),
  )

  it.effect("uses compaction.md for compaction", () =>
    Effect.gen(function* () {
      const hooks = yield* PluginHooks.Service
      yield* host
      const event: SessionHooks["compaction"] = { ...context("build") }
      yield* hooks.trigger("session", "compaction", event)
      expect(event.system[0]?.text).toBe(COMPACTION.trimEnd())
      expect(event.system[1]?.text).toBe("Project instructions")
    }),
  )

  it.effect("MOLLY_PROMPT=0 gives the stock prompts, tool descriptions and compaction back", () =>
    Effect.gen(function* () {
      process.env.MOLLY_PROMPT = "0"
      const hooks = yield* PluginHooks.Service
      yield* host
      const event = context("build", "gemini-2.5-pro")
      yield* hooks.trigger("session", "context", event)
      expect(event.system[0]?.text).toBe(SessionSystemPrompt.render(stock, Object.keys(event.tools)))
      expect(event.tools.shell?.description).toBe("stock shell")
      const compaction: SessionHooks["compaction"] = { ...context("build", "gemini-2.5-pro") }
      yield* hooks.trigger("session", "compaction", compaction)
      expect(compaction.system[0]?.text).toBe(stock)
    }),
  )
})

describe("molly prompt texts", () => {
  test("base.md carries its tool guidance itself, so no placeholder is left to render", () => {
    expect(BASE).not.toContain("${")
  })

  test("claude-agent.md is a short overlay, not a second agent prompt", () => {
    // It sits on top of Claude Code's own prompt, so it must not rename the identity or restate tool rules.
    expect(CLAUDE_AGENT.length).toBeLessThan(BASE.length / 4)
    expect(CLAUDE_AGENT).not.toContain("${")
    expect(CLAUDE_AGENT).not.toMatch(/you are molly/i)
    expect(CLAUDE_AGENT).not.toContain("# Using tools")
    expect(MollyPromptPlugin.claudeAgentOverlay({})).toBe(CLAUDE_AGENT.trimEnd())
    expect(MollyPromptPlugin.claudeAgentOverlay({ MOLLY_PROMPT: "0" })).toBeUndefined()
  })

  test("tools.md sections parse, with a header before the first one ignored", () => {
    const sections = MollyPromptPlugin.parseToolSections(TOOLS)
    expect(sections.size).toBeGreaterThanOrEqual(11)
    for (const [name, text] of sections) expect(text, name).not.toBe("")
    expect(MollyPromptPlugin.parseToolSections("header\n## a\nx\n```\n## b\n```\n## c\ny").get("b")).toBeUndefined()
  })

  test("keeps the stock per-session tail of a description", () => {
    expect(MollyPromptPlugin.mergeDescription("old\n\nAvailable subagents:\n- a", "new")).toBe(
      "new\n\nAvailable subagents:\n- a",
    )
    expect(MollyPromptPlugin.mergeDescription("old", "new")).toBe("new")
  })

  test("every tools.md section names a registered tool", () => {
    const registered = [shell, subagent, read, edit, write, grep, glob, question, skill, webfetch, websearch].sort()
    expect([...MollyPromptPlugin.toolSections.keys()].sort()).toEqual(registered)
  })

  test("no team role sets its own system, so base.md sits under all of them", () => {
    expect(TeamRoles.all.length).toBeGreaterThan(0)
    for (const role of TeamRoles.all) {
      expect(Object.keys(role), role.id).not.toContain("system")
      expect(role.instructions, role.id).not.toBe("")
    }
  })
})
