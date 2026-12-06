import { afterAll, describe, expect } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { LanguageModel } from "@opencode/ai/effect"
import type { AI } from "@opencode/ai/effect"
import { OpenAIChat } from "@opencode/ai/protocols"
import { TestLLM } from "@opencode/ai/testing"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Plugin } from "@opencode/core/plugin"
import { Rpc } from "@opencode/core/rpc"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { MollyModels } from "@opencode/schema/molly-models"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, Effect, Layer } from "effect"
import { tempGlobalLayer } from "../../fixture/global"
import { offlineModels } from "../../fixture/models"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { testEffect } from "../../lib/effect"

process.env.MOLLY_FLAG_DEFAULTS ??= "0"
// The plugin reads MOLLY_HOME from the environment on every call: point it at a temporary directory, never at ~/.molly.
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-models-rpc-")))
const previousHome = process.env.MOLLY_HOME
const previousJudge = process.env.MOLLY_JUDGE
const previousCaps = ["MOLLY_CAP_SESSION", "MOLLY_CAP_DAY", "MOLLY_CAP_MONTH"].map((name) => [name, process.env[name]] as const)
process.env.MOLLY_HOME = path.join(tmp, "home")
delete process.env.MOLLY_JUDGE
for (const [name] of previousCaps) delete process.env[name]
afterAll(() => {
  if (previousHome === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = previousHome
  if (previousJudge !== undefined) process.env.MOLLY_JUDGE = previousJudge
  for (const [name, value] of previousCaps) if (value !== undefined) process.env[name] = value
  rmSync(tmp, { recursive: true, force: true })
})

const e2e = testEffect(Layer.empty)
const nodes = LayerNode.group([Database.node, Bus.node, Job.node, Session.node, SessionExecution.node, LocationServiceMap.node, SessionStore.node, KV.node])

const harness = Effect.fnUntraced(function* (files: Record<string, string> = {}) {
  // Each test starts from an empty home: the settings, slot and ledger files are shared by the whole run otherwise.
  rmSync(path.join(tmp, "home"), { recursive: true, force: true })
  const dir = yield* tmpdirScoped()
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir.path, name)), { recursive: true })
    writeFileSync(path.join(dir.path, name), text)
  }
  const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
  const scope = yield* Effect.scope
  const global = yield* Layer.buildWithScope(tempGlobalLayer, scope)
  const llmContext = yield* Layer.buildWithScope(TestLLM.testLayer({ fallback: TestLLM.text("fallback", "fallback") }), scope)
  const context = yield* Layer.buildWithScope(
    AppNodeBuilder.build(nodes, [
      Database.node.replace(Database.configured({ path: ":memory:" })),
      Global.node.replace(Layer.succeedContext(global)),
      offlineModels,
      LayerNodePlatform.aiClient.replace(Layer.succeedContext(llmContext as Context.Context<AI.Service>)),
      SessionRunnerModel.node.replace(
        Layer.succeed(
          SessionRunnerModel.Service,
          SessionRunnerModel.Service.of({
            select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
            resolve: () =>
              Effect.succeed(
                SessionRunnerModel.resolved(LanguageModel.make({ id: "x", provider: "test", route: OpenAIChat.route }), {
                  capabilities: { tools: true, input: ["text"], output: ["text"] },
                  cost: [],
                  limit: { context: 200_000, output: 32_000 },
                }),
              ),
          }),
        ),
      ),
    ]),
    scope,
  )
  const services = yield* Context.get(context, LocationServiceMap.Service).contextEffect(location)
  yield* Plugin.awaitActivation.pipe(Effect.provideContext(services))
  const rpc = Context.get(services, Rpc.Service).client(MollyModels.Definition)
  return { dir: dir.path, rpc, config: Context.get(global, Global.Service).config }
})


const read = (file: string) => readFileSync(file, "utf8")
const json = (file: string) => JSON.parse(read(file)) as Record<string, any>

describe("molly.models over the real plugin host", () => {
  e2e.live("read answers for the project: every role, the slots, routing, caps and where each file is", () =>
    Effect.gen(function* () {
      const h = yield* harness({ ".molly/routing.json": JSON.stringify({ caps: { day: 8 } }) })
      const view = yield* h.rpc.read({})

      expect(view.directory).toBe(h.dir)
      expect(view.roles.map((role) => role.id)).toEqual(["molly", "scout", "researcher", "implementer", "verifier", "code-reviewer", "advisor"])
      expect(view.roles.find((role) => role.id === "molly")).toMatchObject({ kind: "brain", slot: null, source: "inherited" })
      expect(view.roles.find((role) => role.id === "scout")).toMatchObject({ kind: "role", slot: "fast", global: null, project: null })
      // No provider is connected in the host, so the advisor has no model and the others inherit.
      expect(view.roles.find((role) => role.id === "advisor")).toMatchObject({ source: "none", available: false, model: null })
      expect(view.slots.map((slot) => slot.slot)).toEqual(["fast", "standard", "advisor", "autoReviewer"])
      expect(view.caps).toEqual([
        // The built-in caps stand in where nobody set one; the project's lower day cap wins over the built-in $30.
        { scope: "session", global: null, project: null, effective: 10, spent: null },
        { scope: "day", global: null, project: 8, effective: 8, spent: 0 },
        { scope: "month", global: null, project: null, effective: 150, spent: 0 },
      ])
      // The host has a test provider, neither OpenRouter nor Claude Agent: the models work, so there is no hint.
      expect(view.setup).toEqual({ provider: "other", hint: null })
      expect(view.files.globalConfig).toBe(path.join(h.config, "opencode.jsonc"))
      expect(view.files.projectConfig).toBe(path.join(h.dir, "opencode.jsonc"))
      expect(view.files.routing).toBe(path.join(tmp, "home", "routing", "settings.json"))
      expect(view.files.slots).toBe(path.join(tmp, "home", "team", "slots.json"))
      expect(view.files.projectProfiles).toBe(path.join(h.dir, ".molly", "profiles.json"))
      expect(view.profiles.projectTrust).toBe("absent")
      expect(view.profiles.rows.length).toBeGreaterThan(0)
    }),
  )

  e2e.live("a project profile file shows as not approved with the code to type, and the page cannot approve it", () =>
    Effect.gen(function* () {
      const profiles = JSON.stringify({ profiles: { mine: { match: ["x/*"], options: { temperature: 0.2 } } } })
      const h = yield* harness({ ".molly/profiles.json": profiles })
      const view = yield* h.rpc.read({})

      expect(view.profiles.projectTrust).toBe("unapproved")
      expect(view.profiles.projectCode).toMatch(/^[0-9a-f]{16}$/)
      expect(view.profiles.rows.some((row) => row.id === "mine")).toBe(false)
      // There is no method that approves it: the contract has read and four writes, none of them a trust store.
      expect(Object.keys(MollyModels.Definition.methods).sort()).toEqual(["read", "setCap", "setRole", "setRouting", "setSlot"])
      expect(read(path.join(h.dir, ".molly", "profiles.json"))).toBe(profiles)
    }),
  )

  e2e.live("setRole writes the user's config or the project's, keeps what else is in the file, and clearing removes the key", () =>
    Effect.gen(function* () {
      const h = yield* harness({ "opencode.jsonc": `{\n  // mine\n  "shell": "/bin/zsh"\n}\n` })
      const globalFile = path.join(h.config, "opencode.jsonc")

      const afterGlobal = yield* h.rpc.setRole({ layer: "global", role: "scout", model: "anthropic/claude-haiku-5-5" })
      expect(json(globalFile).agents.scout.model).toBe("anthropic/claude-haiku-5-5")
      // The write is picked up live: the answer already shows the role running on the model, from config.
      expect(afterGlobal.roles.find((role) => role.id === "scout")).toMatchObject({
        global: "anthropic/claude-haiku-5-5",
        project: null,
        model: "anthropic/claude-haiku-5-5",
        source: "config",
      })

      const afterProject = yield* h.rpc.setRole({ layer: "project", role: "scout", model: "openrouter/z-ai/glm-5.3" })
      expect(read(path.join(h.dir, "opencode.jsonc"))).toContain("// mine")
      expect(read(path.join(h.dir, "opencode.jsonc"))).toContain(`"shell": "/bin/zsh"`)
      expect(afterProject.roles.find((role) => role.id === "scout")).toMatchObject({
        global: "anthropic/claude-haiku-5-5",
        project: "openrouter/z-ai/glm-5.3",
      })
      // The user's own file did not change when the project's did.
      expect(json(globalFile).agents.scout.model).toBe("anthropic/claude-haiku-5-5")

      const cleared = yield* h.rpc.setRole({ layer: "project", role: "scout", model: null })
      expect(cleared.roles.find((role) => role.id === "scout")?.project).toBeNull()
      expect(read(path.join(h.dir, "opencode.jsonc"))).not.toContain("agents")
    }),
    30_000,
  )

  e2e.live("setRole refuses an unknown role, a model that is not provider/model, and a config that does not parse", () =>
    Effect.gen(function* () {
      const broken = `{ "agents": `
      const h = yield* harness({ "opencode.jsonc": broken })

      expect(yield* Effect.flip(h.rpc.setRole({ layer: "global", role: "wizard", model: "a/b" }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(h.rpc.setRole({ layer: "global", role: "scout", model: "haiku" }))).toMatchObject({
        type: "invalid",
        data: { reason: expect.stringContaining("provider/model") },
      })
      expect(yield* Effect.flip(h.rpc.setRole({ layer: "project", role: "scout", model: "a/b" }))).toMatchObject({
        type: "invalid",
        data: { reason: expect.stringContaining("nothing was written") },
      })
      expect(read(path.join(h.dir, "opencode.jsonc"))).toBe(broken)
    }),
  )

  e2e.live("the Auto reviewer is a slot of its own, saved with the others", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const view = yield* h.rpc.setSlot({ slot: "autoReviewer", model: "claude-agent/haiku" })

      expect(json(path.join(tmp, "home", "team", "slots.json"))).toMatchObject({ autoReviewer: "claude-agent/haiku" })
      expect(view.slots.find((slot) => slot.slot === "autoReviewer")).toMatchObject({ override: "claude-agent/haiku" })
      const cleared = yield* h.rpc.setSlot({ slot: "autoReviewer", model: null })
      expect(cleared.slots.find((slot) => slot.slot === "autoReviewer")?.override).toBeNull()
    }),
  )

  e2e.live("setSlot writes the user's slot file only, and the slot shows the choice", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const view = yield* h.rpc.setSlot({ slot: "standard", model: "claude-agent/sonnet" })

      expect(json(path.join(tmp, "home", "team", "slots.json"))).toEqual({ standard: "claude-agent/sonnet" })
      expect(view.slots.find((slot) => slot.slot === "standard")).toMatchObject({ override: "claude-agent/sonnet" })

      const cleared = yield* h.rpc.setSlot({ slot: "standard", model: null })
      expect(cleared.slots.find((slot) => slot.slot === "standard")?.override).toBeNull()
      expect(yield* Effect.flip(h.rpc.setSlot({ slot: "fast", model: "nope" }))).toMatchObject({ type: "invalid" })
    }),
  )

  e2e.live("setRouting patches the user's routing file and leaves routes, allow and warnAt alone", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const file = path.join(tmp, "home", "routing", "settings.json")
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify({ routes: { title: "t/t" }, allow: ["x/y"], warnAt: 0.7, caps: { month: 100 } }))

      const view = yield* h.rpc.setRouting({ patch: { cheap: "openrouter/google/gemini-flash", escalationModel: "anthropic/claude-opus-5-5", auto: true } })

      expect(json(file)).toMatchObject({
        cheap: "openrouter/google/gemini-flash",
        escalation: { model: "anthropic/claude-opus-5-5", auto: true },
        routes: { title: "t/t" },
        allow: ["x/y"],
        warnAt: 0.7,
        caps: { month: 100 },
      })
      expect(view.routing).toMatchObject({ cheap: "openrouter/google/gemini-flash", escalation: { model: "anthropic/claude-opus-5-5", auto: true } })

      const off = yield* h.rpc.setRouting({ patch: { cheap: null, escalationModel: null, auto: false } })
      expect(off.routing).toMatchObject({ cheap: null, escalation: { model: null, auto: false } })
      expect(json(file).routes).toEqual({ title: "t/t" })
    }),
  )

  e2e.live("with no cap of the user's, a project cannot raise the built-in one either", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const over = yield* Effect.flip(h.rpc.setCap({ layer: "project", scope: "day", amount: 100 }))
      expect(over).toMatchObject({ type: "invalid", data: { reason: expect.stringContaining("can only lower a cap") } })
      const lowered = yield* h.rpc.setCap({ layer: "project", scope: "day", amount: 12 })
      expect(lowered.caps.find((cap) => cap.scope === "day")).toMatchObject({ global: null, project: 12, effective: 12 })
    }),
  )

  e2e.live("a project can lower a cap and never raise one; raising the user's own cap later leaves the project's file as it was", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const project = path.join(h.dir, ".molly", "routing.json")

      yield* h.rpc.setCap({ layer: "global", scope: "day", amount: 20 })
      expect(json(path.join(tmp, "home", "routing", "settings.json")).caps).toEqual({ day: 20 })

      const widen = yield* Effect.flip(h.rpc.setCap({ layer: "project", scope: "day", amount: 25 }))
      expect(widen).toMatchObject({ type: "invalid", data: { reason: expect.stringContaining("can only lower a cap") } })
      expect(() => read(project)).toThrow()

      const lowered = yield* h.rpc.setCap({ layer: "project", scope: "day", amount: 8 })
      expect(json(project).caps).toEqual({ day: 8 })
      expect(lowered.caps.find((cap) => cap.scope === "day")).toMatchObject({ global: 20, project: 8, effective: 8 })

      const bytes = read(project)
      const raised = yield* h.rpc.setCap({ layer: "global", scope: "day", amount: 50 })
      expect(read(project)).toBe(bytes)
      expect(raised.caps.find((cap) => cap.scope === "day")).toMatchObject({ global: 50, project: 8, effective: 8 })

      // Where the user has no cap, a project may add one.
      const added = yield* h.rpc.setCap({ layer: "project", scope: "month", amount: 40 })
      expect(added.caps.find((cap) => cap.scope === "month")).toMatchObject({ global: null, project: 40, effective: 40 })

      const removed = yield* h.rpc.setCap({ layer: "project", scope: "day", amount: null })
      expect(removed.caps.find((cap) => cap.scope === "day")).toMatchObject({ project: null, effective: 50 })
      expect(yield* Effect.flip(h.rpc.setCap({ layer: "global", scope: "day", amount: -1 }))).toMatchObject({ type: "invalid" })
    }),
  )

  e2e.live("the environment's cap counts as the user's: a project cannot rise above it either", () =>
    Effect.gen(function* () {
      process.env.MOLLY_CAP_SESSION = "3"
      try {
        const h = yield* harness()
        const failure = yield* Effect.flip(h.rpc.setCap({ layer: "project", scope: "session", amount: 4 }))

        expect(failure).toMatchObject({ type: "invalid" })
        expect((yield* h.rpc.read({})).caps.find((cap) => cap.scope === "session")).toMatchObject({ global: 3, effective: 3 })
      } finally {
        delete process.env.MOLLY_CAP_SESSION
      }
    }),
  )
})
