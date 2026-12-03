import { afterEach, describe, expect } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { SystemPart } from "@opencode/ai/effect"
import { Agent } from "@opencode/core/agent"
import { AgentInstructions } from "@opencode/core/instructions/agent"
import { Instructions } from "@opencode/core/instructions/index"
import { Plugin } from "@opencode/core/plugin"
import { AgentPlugin, PROMPT_EXPLORE } from "@opencode/core/plugin/agent"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { MollyPromptPlugin } from "@opencode/core/plugin/molly/prompt"
import { OptimizePlugin } from "@opencode/core/plugin/optimize"
import { PlanPlugin } from "@opencode/core/plugin/plan"
import { Provider } from "@opencode/core/provider"
import { Session } from "@opencode/core/session"
import { SessionSystemPrompt } from "@opencode/core/session/system-prompt"
import TeamPlugin, { guard as TeamGuardPlugin } from "@opencode/plugin-team"
import { TeamRoles } from "@opencode/plugin-team/roles"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Model } from "@opencode/schema/model"
import { Effect } from "effect"
import { testEffect } from "../../lib/effect"
import { PluginTestLayer } from "../fixture"

const { base: BASE } = MollyPromptPlugin.texts

const it = testEffect(PluginTestLayer)
const tools = ["shell", "read", "grep", "glob", "edit", "write", "subagent"]
const stock = SessionSystemPrompt.make(tools)

type Edit = Parameters<Parameters<Agent.Interface["transform"]>[0]>[0]

/**
 * What the server does at start, in its order: the stock agents, molly's prompt, then (after the config layer, which
 * `config` stands in for) the team and the explore fix. `config` edits agents the way a user's config does.
 */
const host = (config?: (editor: Edit) => void) =>
  Effect.gen(function* () {
    const agents = yield* Agent.Service
    const plugins = yield* Plugin.Service
    const catalog = yield* Provider.Service
    yield* catalog.transform((editor) =>
      editor.models.update(Provider.ID.make("test"), Model.ID.make("claude-sonnet-4"), () => {}),
    )
    const pluginHost = yield* PluginHost.make(plugins, "test")
    const start = (plugin: { readonly effect: (ctx: typeof pluginHost) => Effect.Effect<unknown, never, never> }) =>
      plugin.effect(pluginHost)
    yield* Effect.forEach([AgentPlugin.Plugin, PlanPlugin.Plugin], (plugin) => start(plugin as never), { discard: true })
    yield* Effect.forEach([...OptimizePlugin.Plugins, MollyPromptPlugin.Plugin], (plugin) => start(plugin as never), {
      discard: true,
    })
    yield* start(TeamPlugin as never)
    if (config) yield* agents.transform(config)
    yield* Effect.forEach([TeamGuardPlugin, MollyPromptPlugin.Explore], (plugin) => start(plugin as never), {
      discard: true,
    })
    return agents
  })

/** The prompt a session of this agent sends, as `baseTranscript` builds it and the `context` hook then edits it. */
const promptDump = (agents: Agent.Interface, id: string) =>
  Effect.gen(function* () {
    const hooks = yield* PluginHooks.Service
    const info = yield* agents.get(Agent.ID.make(id))
    if (!info) return yield* Effect.die(new Error(`no agent ${id}`))
    const list = AgentInstructions.make(info)
    const values = Object.fromEntries(
      (yield* Instructions.read(list)).flatMap((entry) =>
        typeof entry.value === "object" && entry.value !== null && "active" in entry.value
          ? [[entry.key, entry.value]]
          : [],
      ),
    )
    const rendered = Instructions.renderInitial(list, values as never)
    const event: SessionHooks["context"] = {
      sessionID: Session.ID.make("ses_molly_everywhere"),
      agent: info.id,
      model: Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("claude-sonnet-4") }),
      system: [SystemPart.make(info.system ?? stock), SystemPart.make(Instructions.join(rendered))].filter(
        (part) => part.text.length > 0,
      ),
      messages: [],
      tools: Object.fromEntries(
        tools.map((name) => [name, { description: `stock ${name}`, input: { type: "object" } }]),
      ) as SessionHooks["context"]["tools"],
      options: {},
    }
    yield* hooks.trigger("session", "context", event)
    return event
  })

const expectedBase = SessionSystemPrompt.render(BASE.trimEnd(), tools)

/** The role text each agent adds on top of the base. */
const roleText: Record<string, string> = {
  molly: TeamRoles.brain.instructions,
  scout: TeamRoles.scout.instructions,
  researcher: TeamRoles.researcher.instructions,
  implementer: TeamRoles.implementer.instructions,
  verifier: TeamRoles.verifier.instructions,
  "code-reviewer": TeamRoles.reviewer.instructions,
  advisor: TeamRoles.advisor.instructions,
  plan: "You are in Plan mode.",
  explore: PROMPT_EXPLORE,
  build: "",
  general: "",
}

const harnessRule = "A `<system-update>` arrives mid-session"
const occurrences = (text: string, needle: string) => text.split(needle).length - 1

describe("molly everywhere", () => {
  afterEach(() => {
    delete process.env.MOLLY_PROMPT
  })

  for (const [id, text] of Object.entries(roleText)) {
    it.effect(`${id}: system[0] is base.md, the role text follows, the harness rules appear once`, () =>
      Effect.gen(function* () {
        const agents = yield* host()
        const event = yield* promptDump(agents, id)
        // `MOLLY_PROMPT_DUMP=<dir> bun test everywhere` writes each agent's system parts, to read the prompt by eye.
        const dump = process.env.MOLLY_PROMPT_DUMP
        if (dump) {
          mkdirSync(dump, { recursive: true })
          writeFileSync(
            join(dump, `${id}.txt`),
            event.system.map((part, index) => `===== system[${index}] =====\n${part.text}`).join("\n\n"),
          )
        }
        expect(event.system[0]?.text).toBe(expectedBase)
        expect(event.system[0]?.text.startsWith(BASE.trimEnd().slice(0, 80))).toBe(true)
        if (text) {
          expect(event.system[1]?.text).toContain(text)
          expect(event.system[0]?.text).not.toContain(text)
        } else {
          expect(event.system).toHaveLength(1)
        }
        const all = event.system.map((part) => part.text).join("\n")
        expect(occurrences(all, harnessRule)).toBe(1)
        expect(occurrences(all, "A `<background-result>` arrives")).toBe(1)
        // tools.md applies everywhere too.
        expect(event.tools.shell?.description).toBe(MollyPromptPlugin.toolSections.get("shell")!)
      }),
    )
  }

  it.effect("the roles keep their read-only layer and their report contract", () =>
    Effect.gen(function* () {
      const agents = yield* host()
      for (const role of TeamRoles.all.filter((item) => item.readOnly)) {
        const info = yield* agents.get(Agent.ID.make(role.id))
        expect(info?.permissions.some((rule) => rule.effect === "allow" && rule.action === "edit"), role.id).toBe(false)
        expect(info?.permissions.at(-1), role.id).toEqual({ action: "shell", resource: "*>*", effect: "deny" })
      }
      for (const id of TeamRoles.team) {
        const event = yield* promptDump(agents, id)
        expect(event.system[1]?.text, id).toContain("first line")
      }
    }),
  )

  it.effect("hidden utility agents keep their own prompt", () =>
    Effect.gen(function* () {
      const agents = yield* host()
      for (const id of ["title", "summary"]) {
        const info = yield* agents.get(Agent.ID.make(id))
        expect(info?.system).toBeDefined()
        const event = yield* promptDump(agents, id)
        expect(event.system[0]?.text).toBe(info!.system!)
      }
    }),
  )

  it.effect("a user's own system for explore wins and is not duplicated", () =>
    Effect.gen(function* () {
      const agents = yield* host((editor) => editor.update(Agent.ID.make("explore"), (agent) => void (agent.system = "Mine")))
      const info = yield* agents.get(Agent.ID.make("explore"))
      expect(info?.system).toBe("Mine")
      expect(info?.instructions).toBeUndefined()
      const event = yield* promptDump(agents, "explore")
      expect(event.system.map((part) => part.text)).toEqual(["Mine"])
    }),
  )

  it.effect("MOLLY_PROMPT=0 leaves every agent on the stock prompt, explore included", () =>
    Effect.gen(function* () {
      process.env.MOLLY_PROMPT = "0"
      const agents = yield* host()
      for (const id of ["build", "general", "plan", "molly", "scout"]) {
        const event = yield* promptDump(agents, id)
        // The stock text, plus whatever the model optimizer appends for this model.
        expect(event.system[0]?.text.startsWith(SessionSystemPrompt.render(stock, tools)), id).toBe(true)
        expect(event.system[0]?.text, id).not.toContain(BASE.trimEnd().slice(0, 80))
      }
      const explore = yield* agents.get(Agent.ID.make("explore"))
      expect(explore?.system).toBe(PROMPT_EXPLORE)
      expect(explore?.instructions).toBeUndefined()
    }),
  )

  it.effect("molly is the default agent, build is hidden but still there for sessions that run it, plan stays", () =>
    Effect.gen(function* () {
      const agents = yield* host()
      expect(String((yield* agents.select()).id)).toBe("molly")
      expect(String((yield* agents.list())[0]?.id)).toBe("molly")
      const molly = yield* agents.get(Agent.ID.make("molly"))
      expect(String(molly?.name)).toBe("Molly")
      const build = yield* agents.select(Agent.ID.make("build"))
      expect(build.info?.hidden).toBe(true)
      const selectable = (yield* agents.list()).filter((agent) => agent.mode !== "subagent" && !agent.hidden)
      expect(selectable.map((agent) => String(agent.id))).toEqual(["molly", "plan"])
    }),
  )

  it.effect("default_agent in config still overrides the default", () =>
    Effect.gen(function* () {
      const agents = yield* host((editor) => editor.default(Agent.ID.make("plan")))
      expect(String((yield* agents.select()).id)).toBe("plan")
    }),
  )

  it.effect("a user can bring build back with agents.build.hidden: false and default_agent: build", () =>
    Effect.gen(function* () {
      const agents = yield* host((editor) => {
        editor.update(Agent.ID.make("build"), (agent) => void (agent.hidden = false))
        editor.default(Agent.ID.make("build"))
      })
      expect(String((yield* agents.select()).id)).toBe("build")
    }),
  )
})
