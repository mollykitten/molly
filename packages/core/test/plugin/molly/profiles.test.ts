import { afterEach, beforeEach, describe, expect } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SystemPart } from "@opencode/ai/effect"
import { Agent } from "@opencode/core/agent"
import { Plugin } from "@opencode/core/plugin"
import { AgentPlugin } from "@opencode/core/plugin/agent"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { MollyProfilesPlugin } from "@opencode/core/plugin/molly/profiles"
import { MollyPromptPlugin } from "@opencode/core/plugin/molly/prompt"
import { OptimizePlugin } from "@opencode/core/plugin/optimize"
import { Provider } from "@opencode/core/provider"
import { Session } from "@opencode/core/session"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionSystemPrompt } from "@opencode/core/session/system-prompt"
import { modelTools } from "@opencode/core/tool/model-policy"
import { ProfileApply, ProfileConfig } from "@opencode/plugin-team/profiles"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import type { ToolHooks } from "@opencode/plugin/effect/tool"
import { Model } from "@opencode/schema/model"
import { Tool } from "@opencode/schema/tool"
import { Effect } from "effect"
import { testEffect } from "../../lib/effect"
import { PluginTestLayer } from "../fixture"
import { host as fakeHost } from "../host"

const it = testEffect(PluginTestLayer)
const toolNames = ["shell", "read", "grep", "glob", "edit", "write", "subagent"]
const stock = SessionSystemPrompt.make(toolNames)
const { base: BASE } = MollyPromptPlugin.texts
const expectedBase = SessionSystemPrompt.render(BASE.trimEnd(), toolNames)

const ids = {
  kimi: ["openrouter", "moonshotai/kimi-k3.1-pro"],
  glm: ["openrouter", "z-ai/glm-5.3"],
  deepseek: ["lutheos", "deepseek-v4.1-flash"],
  claude: ["anthropic", "claude-sonnet-5-5"],
  gpt: ["openai", "gpt-5.5"],
  other: ["somewhere", "llama-9"],
} as const

const started = Effect.gen(function* () {
  const catalog = yield* Provider.Service
  const plugins = yield* Plugin.Service
  const hooks = yield* PluginHooks.Service
  yield* catalog.transform((editor) => {
    for (const [provider, id] of Object.values(ids)) editor.models.update(Provider.ID.make(provider), Model.ID.make(id), () => {})
  })
  const pluginHost = yield* PluginHost.make(plugins, "test")
  const start = (plugin: { readonly effect: (ctx: typeof pluginHost) => Effect.Effect<unknown, never, never> }) =>
    plugin.effect(pluginHost)
  // The order the server uses: the stock agents, the model optimizers, molly's base prompt, then the profiles.
  yield* Effect.forEach(
    [AgentPlugin.Plugin, ...OptimizePlugin.Plugins, MollyPromptPlugin.Plugin, MollyProfilesPlugin.Plugin],
    (plugin) => start(plugin as never),
    { discard: true },
  )
  return hooks
})

const context = (model: readonly [string, string], agent = "build", options: Record<string, unknown> = {}): SessionHooks["context"] => ({
  sessionID: Session.ID.make(`ses_profiles_${model[1].replaceAll(/[^a-z0-9]/g, "_")}`),
  agent: Agent.ID.make(agent),
  model: Model.Ref.make({ providerID: Provider.ID.make(model[0]), id: Model.ID.make(model[1]) }),
  system: [SystemPart.make(stock), SystemPart.make("INSTRUCTIONS")],
  messages: [],
  tools: Object.fromEntries(
    toolNames.map((name) => [name, { description: `stock ${name}`, input: { type: "object" } }]),
  ) as SessionHooks["context"]["tools"],
  options: { maxTokens: 32000, ...options },
})

const trigger = (hooks: PluginHooks.Interface, event: SessionHooks["context"]) => hooks.trigger("session", "context", event)
const sectionCount = (event: SessionHooks["context"]) =>
  event.system.filter((part) => ProfileApply.markedProfile(part) !== undefined).length

describe("molly profiles plugin", () => {
  let home: string
  const saved: Record<string, string | undefined> = {}
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "molly-profiles-core-"))
    for (const key of ["MOLLY_HOME", "MOLLY_PROFILES", "MOLLY_PROMPT", "MOLLY_PROFILE_LOG"]) saved[key] = process.env[key]
    process.env.MOLLY_HOME = home
    delete process.env.MOLLY_PROFILES
    delete process.env.MOLLY_PROMPT
    delete process.env.MOLLY_PROFILE_LOG
  })
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(home, { recursive: true, force: true })
  })
  const userFile = (value: unknown) => writeFileSync(join(home, "profiles.json"), JSON.stringify(value))

  it.effect("appends the profile's section after base.md, as its own part, and keeps everything else", () =>
    Effect.gen(function* () {
      const hooks = yield* started
      const event = context(ids.kimi)
      yield* trigger(hooks, event)
      expect(event.system.map((part) => part.text)).toEqual([expectedBase, event.system[1]!.text, "INSTRUCTIONS"])
      expect(ProfileApply.markedProfile(event.system[1]!)).toBe("kimi-k3")
      expect(event.system[1]!.text).toContain("Tool use notes for this model")
      expect(event.system[0]!.text).not.toContain("Tool use notes for this model")
    }),
  )

  it.effect("adds the section exactly once: on the same request twice, and on every fresh request", () =>
    Effect.gen(function* () {
      const hooks = yield* started
      const event = context(ids.kimi)
      yield* trigger(hooks, event)
      yield* trigger(hooks, event)
      expect(sectionCount(event)).toBe(1)
      for (let turn = 0; turn < 3; turn++) {
        const next = context(ids.kimi)
        yield* trigger(hooks, next)
        expect(sectionCount(next)).toBe(1)
      }
    }),
  )

  it.effect("Claude and GPT are untouched: the request is the same with profiles on and off", () =>
    Effect.gen(function* () {
      const hooks = yield* started
      for (const model of [ids.claude, ids.gpt, ids.other]) {
        process.env.MOLLY_PROFILES = "0"
        const off = context(model)
        yield* trigger(hooks, off)
        delete process.env.MOLLY_PROFILES
        const on = context(model)
        yield* trigger(hooks, on)
        expect(on, model[1]).toEqual(off)
        expect(sectionCount(on)).toBe(0)
      }
    }),
  )

  it.effect("sets the request options a family asks for, and only where the request left a gap", () =>
    Effect.gen(function* () {
      const hooks = yield* started
      const glm = context(ids.glm)
      yield* trigger(hooks, glm)
      expect(glm.options).toMatchObject({ maxTokens: 32000, temperature: 0.7, topP: 1 })
      const set = context(ids.glm, "build", { temperature: 0.1 })
      yield* trigger(hooks, set)
      expect(set.options.temperature).toBe(0.1)
      const kimi = context(ids.kimi)
      yield* trigger(hooks, kimi)
      expect(kimi.options).toEqual({ maxTokens: 32000 })
    }),
  )

  it.effect("a temperature the user set on the agent's request is not overridden, and its other gaps are still filled", () =>
    Effect.gen(function* () {
      const agents = yield* Agent.Service
      const hooks = yield* started
      yield* agents.transform((editor) =>
        editor.update(Agent.ID.make("build"), (agent) => {
          agent.request.body.temperature = 0.1
        }),
      )
      const glm = context(ids.glm)
      yield* trigger(hooks, glm)
      expect(glm.options.temperature).toBeUndefined()
      expect(glm.options.topP).toBe(1)
    }),
  )

  it.effect("the base prompt wins over optimize: no section without base.md, none on an agent with its own system", () =>
    Effect.gen(function* () {
      const hooks = yield* started
      process.env.MOLLY_PROMPT = "0"
      const off = context(ids.kimi)
      yield* trigger(hooks, off)
      expect(sectionCount(off)).toBe(0)
      expect(off.system[0]!.text.startsWith(SessionSystemPrompt.render(stock, toolNames))).toBe(true)
      delete process.env.MOLLY_PROMPT
      // The `title` agent carries its own system text, which base.md leaves alone, and so does the profile.
      const own = context(ids.kimi, "title")
      yield* trigger(hooks, own)
      expect(sectionCount(own)).toBe(0)
    }),
  )

  it.effect("the user's file overrides a built-in profile, adds one, hides tools and can switch it all off", () =>
    Effect.gen(function* () {
      const hooks = yield* started
      userFile({
        profiles: {
          "glm-5": { options: { temperature: 0.2 }, prompt: "Mine.", hideTools: ["glob"] },
          local: { match: ["*llama-9*"], prompt: "Local notes." },
        },
      })
      const glm = context(ids.glm)
      yield* trigger(hooks, glm)
      expect(glm.options.temperature).toBe(0.2)
      expect(glm.system[1]!.text).toBe("Mine.")
      expect(Object.keys(glm.tools)).not.toContain("glob")
      expect(Object.keys(glm.tools)).toContain("grep")
      const other = context(ids.other)
      yield* trigger(hooks, other)
      expect(other.system[1]!.text).toBe("Local notes.")
      userFile({ enabled: false })
      const off = context(ids.glm)
      yield* trigger(hooks, off)
      expect(off.options).toEqual({ maxTokens: 32000 })
      expect(sectionCount(off)).toBe(0)
    }),
  )

  it.effect("writes one line per request saying which profile applied, when asked to", () =>
    Effect.gen(function* () {
      const hooks = yield* started
      const file = join(home, "profile.log")
      process.env.MOLLY_PROFILE_LOG = file
      yield* trigger(hooks, context(ids.deepseek))
      yield* trigger(hooks, context(ids.claude))
      const lines = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line))
      expect(lines).toHaveLength(2)
      expect(lines[0]).toMatchObject({ profile: "deepseek-v4-flash", section: true, options: ["temperature"], model: "lutheos/deepseek-v4.1-flash" })
      expect(lines[1]).toMatchObject({ profile: "claude", section: false, options: [] })
    }),
  )

  it.effect("repair rules run on the tool call of a session whose request used the profile", () =>
    Effect.gen(function* () {
      const hooks = yield* started
      const glm = context(ids.glm)
      yield* trigger(hooks, glm)
      expect(MollyProfilesPlugin.lastProfile(glm.sessionID)?.id).toBe("glm-5")
      const call = (sessionID: SessionHooks["context"]["sessionID"], input: unknown) => {
        const event: ToolHooks["execute.before"] = {
          tool: "edit",
          codemode: false,
          input,
          sessionID,
          agent: Agent.ID.make("build"),
          messageID: SessionMessage.ID.make("msg_profiles"),
          id: Tool.CallID.make("call_profiles"),
        }
        const events: ToolHooks = {
          "execute.before": event,
          "execute.after": { ...event, status: "error", error: new Tool.Error({ message: "unused" }) },
        }
        const base = fakeHost()
        return MollyProfilesPlugin.Repair.effect(
          fakeHost({
            tool: { ...base.tool, hook: (name, callback) => callback(events[name]).pipe(Effect.orDie, Effect.as({ dispose: Effect.void })) },
          }),
        ).pipe(Effect.as(event))
      }
      expect((yield* call(glm.sessionID, { file_path: "a.ts", old_string: "x", new_string: "y" })).input).toEqual({
        path: "a.ts",
        oldString: "x",
        newString: "y",
      })
      const claude = context(ids.claude)
      yield* trigger(hooks, claude)
      const same = { file_path: "a.ts" }
      expect((yield* call(claude.sessionID, same)).input).toBe(same)
    }),
  )
})

describe("model policy with a profile", () => {
  const model = (providerID: string, id: string) => Model.Info.default(Provider.ID.make(providerID), Model.ID.make(id))
  const hidden = (input: Parameters<typeof modelTools>[0]) => [...modelTools(input).hidden].sort()

  it.effect("without a profile the stock policy decides, as before", () =>
    Effect.sync(() => {
      expect(hidden({ model: model("openrouter", "z-ai/glm-5.3"), websearch: true, fullCodeMode: false })).toEqual(["patch"])
      expect(hidden({ model: model("openai", "gpt-5.5"), websearch: true, fullCodeMode: false })).toEqual(["edit", "write"])
    }),
  )

  it.effect("a profile can switch the edit format either way and hide more tools", () =>
    Effect.sync(() => {
      const glm = model("openrouter", "z-ai/glm-5.3")
      expect(hidden({ model: glm, websearch: true, fullCodeMode: false, profile: { editFormat: "patch" } })).toEqual(["edit", "write"])
      expect(hidden({ model: model("openai", "gpt-5.5"), websearch: true, fullCodeMode: false, profile: { editFormat: "edit" } })).toEqual(["patch"])
      expect(hidden({ model: glm, websearch: true, fullCodeMode: false, profile: { hide: ["question", "webfetch"] } })).toEqual([
        "patch",
        "question",
        "webfetch",
      ])
    }),
  )

  it.effect("the built-in profiles leave the stock policy exactly as it is", () =>
    Effect.sync(() => {
      for (const [provider, id] of Object.values(ids)) {
        const resolved = ProfileConfig.resolve("/nonexistent-project", { providerID: provider, id })
        const stockHidden = hidden({ model: model(provider, id), websearch: true, fullCodeMode: true })
        const withProfile = hidden({
          model: model(provider, id),
          websearch: true,
          fullCodeMode: true,
          profile: resolved ? { editFormat: resolved.editFormat, hide: resolved.hideTools } : undefined,
        })
        expect(withProfile, id).toEqual(stockHidden)
      }
    }),
  )
})
