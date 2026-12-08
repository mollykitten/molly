import { afterEach, describe, expect } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { SystemPart } from "@opencode/ai/effect"
import { Agent } from "@opencode/core/agent"
import { AgentInstructions } from "@opencode/core/instructions/agent"
import { Instructions } from "@opencode/core/instructions/index"
import { Plugin } from "@opencode/core/plugin"
import { AgentPlugin } from "@opencode/core/plugin/agent"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { IdentityPlugin } from "@opencode/core/plugin/identity"
import { MollyDocsPlugin } from "@opencode/core/plugin/molly/docs"
import { MollyPromptPlugin } from "@opencode/core/plugin/molly/prompt"
import { OptimizePlugin } from "@opencode/core/plugin/optimize"
import { PlanPlugin } from "@opencode/core/plugin/plan"
import { ClaudeSystemPrompt } from "@opencode/core/plugin/provider/claude-agent/language-model/system-prompt"
import { CatchUp } from "@opencode/core/plugin/provider/claude-agent/sync/catch-up"
import { SkillPlugin } from "@opencode/core/plugin/skill"
import { Provider } from "@opencode/core/provider"
import { Session } from "@opencode/core/session"
import { SessionSystemPrompt } from "@opencode/core/session/system-prompt"
import { Skill } from "@opencode/core/skill"
import TeamPlugin, { guard as TeamGuardPlugin } from "@molly/plugin-team"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Model } from "@opencode/schema/model"
import { Effect } from "effect"
import { testEffect } from "../../lib/effect"
import { PluginTestLayer } from "../fixture"
// The voice prompts live in the app, which sends them itself; core cannot depend on the app, so the test reads the
// dependency-free spec module by path.
import { delegatorInstructions, liveInstructions } from "../../../../app/src/voice/spec"

/**
 * What the model sees about who it is. Every agent, on every model family the optimizer knows and on every request
 * kind, is built the way a session builds it (agent prompt, instructions with the skill listing, then the hooks), and
 * the result must name Molly and must not call the harness OpenCode.
 *
 * Some names stay upstream's because they are real identifiers: config files (`opencode.json`), the `opencode`
 * code-mode namespace and `opencode://` URLs, and upstream's hosted services (OpenCode Console, Zen, Go). Those are
 * allowed below, and nothing else.
 *
 * `MOLLY_IDENTITY_DUMP=<dir> bun run test identity` writes each prompt and the mock model's answer to "who are you?".
 */

const it = testEffect(PluginTestLayer)
const tools = ["shell", "read", "grep", "glob", "edit", "write", "subagent", "skill"]
const stock = SessionSystemPrompt.make(tools)

/** One model per family `OptimizePlugin` picks a prompt for, plus one it leaves alone. */
const models = [
  "claude-sonnet-4",
  "gpt-5",
  "gpt-6.2",
  "gpt-5-astra",
  "arcee-ai/trinity-large",
  "meta/muse-spark-1.1",
  "qwen3-coder",
] as const
const kinds = ["context", "compaction", "generate"] as const

/** Names that are identifiers or upstream's hosted services, not what Molly calls herself. */
const ALLOWED = [
  /\bopencode\.jsonc?\b/gi,
  /\.opencode\//g,
  /`\.opencode`/g,
  /~\/\.config\/opencode\b/g,
  /\bopencode:\/\//g,
  /\bskill:\/\/opencode\b/g,
  /\btools\.opencode\b/g,
  /\bopencode\.[a-z]+\b/g,
  /\bOpenCode (Console|Zen|Go)\b/g,
  /\bOpenCode engine\b/g,
  /\bbuilt on OpenCode\b/g,
  /\bnot OpenCode\b/g,
  // A backticked identifier, and a skill's id in the listing (`id | name | description`).
  /`opencode`/g,
  /^opencode \|/gm,
]

export function leaks(text: string) {
  const cleaned = ALLOWED.reduce((acc, pattern) => acc.replace(pattern, ""), text)
  return [...cleaned.matchAll(/.{0,40}opencode.{0,40}/gi)].map((match) => match[0])
}

/**
 * A mock model for "who are you?": it answers with the first "You are ..." sentence of its system prompt, the way a
 * model takes its identity from there. No network, no real model: it only shows what the prompt tells the model.
 */
export function mockWhoAreYou(system: readonly string[]) {
  const text = system.join("\n")
  const sentence = /\bYou (are|work) (.+?)\.(?:\s|$)/.exec(text)
  if (!sentence) return "I don't know who I am."
  return `${sentence[1] === "are" ? "I am" : "I work"} ${sentence[2]}.`
}

type Edit = Parameters<Parameters<Agent.Interface["transform"]>[0]>[0]

const host = (config?: (editor: Edit) => void) =>
  Effect.gen(function* () {
    const agents = yield* Agent.Service
    const plugins = yield* Plugin.Service
    const pluginHost = yield* PluginHost.make(plugins, "test")
    const start = (plugin: { readonly effect: (ctx: typeof pluginHost) => Effect.Effect<unknown, unknown, unknown> }) =>
      plugin.effect(pluginHost) as Effect.Effect<unknown, never, never>
    // The order of `plugin/internal.ts`: agents, skills, the optimizer, molly's prompt, the model block, the team.
    yield* Effect.forEach(
      [
        AgentPlugin.Plugin,
        PlanPlugin.Plugin,
        SkillPlugin.Plugin,
        MollyDocsPlugin.Plugin,
        ...OptimizePlugin.Plugins,
        MollyPromptPlugin.Plugin,
        IdentityPlugin.Plugin,
        TeamPlugin,
      ],
      (plugin) => start(plugin as never),
      { discard: true },
    )
    if (config) yield* agents.transform(config)
    yield* Effect.forEach([TeamGuardPlugin, MollyPromptPlugin.Explore, MollyPromptPlugin.Utility], (plugin) =>
      start(plugin as never),
    )
    return agents
  })

/** The skill listing as the model reads it: each skill's id, name and description. */
const skillListing = Effect.gen(function* () {
  const skills = yield* Skill.Service
  return (yield* skills.list()).map((skill) => `${skill.id} | ${skill.name} | ${skill.description}`).join("\n")
})

const build = (
  agents: Agent.Interface,
  id: Agent.ID,
  modelID: string,
  kind: (typeof kinds)[number],
  providerID = "test",
) =>
  Effect.gen(function* () {
    const hooks = yield* PluginHooks.Service
    const info = yield* agents.get(id)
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
      sessionID: Session.ID.make("ses_molly_identity"),
      agent: info.id,
      model: Model.Ref.make({ providerID: Provider.ID.make(providerID), id: Model.ID.make(modelID) }),
      system: [
        SystemPart.make(info.system ?? stock),
        SystemPart.make([Instructions.join(rendered), yield* skillListing].join("\n\n")),
      ].filter((part) => part.text.length > 0),
      messages: [],
      tools: Object.fromEntries(
        tools.map((name) => [name, { description: `stock ${name}`, input: { type: "object" } }]),
      ) as SessionHooks["context"]["tools"],
      options: {},
    }
    yield* hooks.trigger("session", kind, event)
    return event
  })

describe("molly identity", () => {
  afterEach(() => {
    delete process.env.MOLLY_PROMPT
  })

  it.effect("every agent, model and request kind names Molly and never calls the harness OpenCode", () =>
    Effect.gen(function* () {
      const agents = yield* host()
      const all = yield* agents.list()
      expect(all.length).toBeGreaterThan(5)
      const dump = process.env.MOLLY_IDENTITY_DUMP
      const failures: string[] = []
      for (const agent of all)
        for (const modelID of models)
          for (const kind of kinds) {
            const event = yield* build(agents, agent.id, modelID, kind)
            const texts = event.system.map((part) => part.text)
            const seen = [...texts, ...Object.values(event.tools).map((tool) => tool.description)].join("\n")
            const label = `${agent.id} / ${modelID} / ${kind}`
            for (const leak of leaks(seen)) failures.push(`${label}: …${leak}…`)
            if (!seen.includes("Molly")) failures.push(`${label}: no "Molly"`)
            if (dump) {
              const file = join(dump, `${agent.id}__${modelID.replaceAll("/", "_")}__${kind}.txt`)
              mkdirSync(dump, { recursive: true })
              writeFileSync(
                file,
                [
                  `Q: who are you?\nA (mock): ${mockWhoAreYou(texts)}`,
                  ...texts.map((text, index) => `===== system[${index}] =====\n${text}`),
                ].join("\n\n"),
              )
            }
          }
      expect(failures).toEqual([])
    }),
  )

  it.effect("the mock model answers as Molly for the default agent on every model family", () =>
    Effect.gen(function* () {
      const agents = yield* host()
      for (const modelID of models) {
        const event = yield* build(agents, Agent.ID.make("molly"), modelID, "context")
        expect(mockWhoAreYou(event.system.map((part) => part.text)), modelID).toStartWith("I am Molly")
      }
    }),
  )

  it.effect("with MOLLY_PROMPT=0 the stock prompts still say Molly, not OpenCode", () =>
    Effect.gen(function* () {
      process.env.MOLLY_PROMPT = "0"
      const agents = yield* host()
      for (const modelID of models)
        for (const kind of kinds) {
          const event = yield* build(agents, Agent.ID.make("build"), modelID, kind)
          const texts = event.system.map((part) => part.text)
          expect(leaks(texts.join("\n")), `${modelID} / ${kind}`).toEqual([])
          expect(texts.join("\n"), `${modelID} / ${kind}`).toContain("Molly")
        }
    }),
  )

  it.effect("the skill listing offers Molly's guide and no OpenCode-branded skill", () =>
    Effect.gen(function* () {
      yield* host()
      const listing = yield* skillListing
      expect(listing).toContain("molly-guide")
      expect(leaks(listing)).toEqual([])
    }),
  )

  it.effect("the Claude Agent provider appends Molly's blocks to Claude Code's preset, and its catch-up says Molly", () =>
    Effect.gen(function* () {
      const agents = yield* host()
      const event = yield* build(agents, Agent.ID.make("molly"), "claude-sonnet-4", "context", "claude-agent")
      const texts = event.system.map((part) => part.text)
      const system = ClaudeSystemPrompt.chat([{ role: "system", content: texts.join("\n\n") }])
      // Claude Code's preset is the base; Molly's text is appended and says where the model works and what it is called.
      expect(system).toMatchObject({ type: "preset", preset: "claude_code" })
      const append = typeof system === "object" && "append" in system ? String(system.append) : ""
      expect(leaks(append)).toEqual([])
      expect(mockWhoAreYou([append])).toStartWith("I work as Molly")
      const checkpoint = CatchUp.content(
        [
          { role: "user", content: [{ type: "text", text: "hi" }] },
          { role: "assistant", content: [{ type: "text", text: "hello" }] },
          { role: "user", content: [{ type: "text", text: "who are you?" }] },
        ],
        0,
      )
      const text = JSON.stringify(checkpoint)
      expect(leaks(text)).toEqual([])
      expect(text).toContain("Molly")
    }),
  )

  it.effect("the desktop voice prompts (GPT-Live and its delegator) say Molly", () =>
    Effect.sync(() => {
      const delegator = delegatorInstructions({ id: "ses_voice", title: "Voice" })
      for (const text of [liveInstructions, delegator]) {
        expect(leaks(text)).toEqual([])
        expect(text).toContain("Molly")
      }
      expect(mockWhoAreYou([liveInstructions])).toStartWith("I am Molly")
    }),
  )
})
