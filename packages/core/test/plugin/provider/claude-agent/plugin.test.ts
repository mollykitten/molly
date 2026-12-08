import { Message, SystemPart } from "@opencode/ai/effect"
import type { LanguageModelV3, LanguageModelV3Prompt } from "@ai-sdk/provider"
import type { AccountInfo } from "@anthropic-ai/claude-agent-sdk"
import { AISDK } from "@opencode/core/aisdk"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import type { ClaudeIO } from "@opencode/core/plugin/provider/claude-agent/claude/io"
import { ClaudeSessions } from "@opencode/core/plugin/provider/claude-agent/claude/sessions"
import { RequestKind } from "@opencode/core/plugin/provider/claude-agent/language-model/request-kind"
import { ClaudeIntegration } from "@opencode/core/plugin/provider/claude-agent/integration"
import { ClaudeProvider } from "@opencode/core/plugin/provider/claude-agent/provider"
import { ClaudeSystemParts } from "@opencode/core/plugin/provider/claude-agent/system-parts"
import { Credential } from "@opencode/core/credential"
import { Database } from "@opencode/core/database/database"
import { Environment } from "@opencode/core/environment/index"
import { Integration } from "@opencode/core/integration"
import { KV } from "@opencode/core/kv"
import { Location } from "@opencode/core/location"
import { Model } from "@opencode/core/model"
import { Money } from "@opencode/schema/money"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { ID, make } from "@opencode/core/plugin/provider/claude-agent/index"
import { limitTurn } from "./lib/limit-turn"
import { Provider } from "@opencode/core/provider"
import { Session } from "@opencode/core/session"
import { SessionInbox } from "@opencode/core/session/inbox"
import { describe, expect } from "bun:test"
import { Effect } from "effect"
import os from "node:os"
import path from "node:path"
import { FakeClaude } from "./lib/fake-claude"
import { FakeIO } from "./lib/fake-io"
import { TestSessions } from "./lib/sessions"
import { eventually } from "../../../lib/eventually"
import { testEffect } from "../../../lib/effect"
import { PluginTestLayer } from "../../fixture"

const it = testEffect(PluginTestLayer)
const integrationID = Integration.ID.make(ClaudeProvider.ID)
const haiku = Model.Ref.make({ providerID: ClaudeProvider.ID, id: Model.ID.make("haiku") })

// The registry outlives the plugin's scope in opencode, so each test closes its own, as an exiting opencode would.
const addPlugin = Effect.fn(function* (io: ClaudeIO.Interface) {
  const registry = ClaudeSessions.registry()
  yield* Effect.addFinalizer(() => registry.close())
  const host = yield* PluginHost.make(yield* Plugin.Service, ID)
  yield* make(io, registry).effect(host)
  return registry
})

const storage = Effect.gen(function* () {
  return PluginHost.storage(yield* KV.Service, ID)
})

const connect = Effect.gen(function* () {
  const credentials = yield* Credential.Service
  return yield* credentials.create({
    integrationID,
    value: Credential.External.make({
      type: "external",
      methodID: Integration.MethodID.make(ClaudeIntegration.METHOD_ID),
    }),
  })
})

const claudeModels = Effect.gen(function* () {
  const result: Model.Info[] = []
  const models = yield* Model.Service
  for (const model of yield* models.all()) {
    if (model.providerID === ClaudeProvider.ID) result.push(model)
  }
  return result
})

const connectionStatus = Effect.gen(function* () {
  const integrations = yield* Integration.Service
  const integration = yield* integrations.get(integrationID)
  return integration?.connections[0]?.status
})

function find(models: readonly Model.Info[], id: string) {
  const model = models.find((model) => model.id === id)
  if (!model) throw new Error(`Expected model ${id}`)
  return model
}

const price = [
  {
    input: Money.USDPerMillionTokens.make(3),
    output: Money.USDPerMillionTokens.make(15),
    cache: { read: Money.USDPerMillionTokens.make(0.3), write: Money.USDPerMillionTokens.make(3.75) },
  },
]

const apiKey: AccountInfo = { apiKeySource: "ANTHROPIC_API_KEY", apiProvider: "firstParty" }

// Stands in for models.dev, which lists prices before the plugin runs
const listPrice = Effect.fn(function* (providerID: Provider.ID, modelID: string) {
  const providers = yield* Provider.Service
  yield* providers.transform((editor) => {
    editor.add({
      info: Provider.Info.empty(providerID),
      models: [{ ...Model.Info.default(providerID, Model.ID.make(modelID)), cost: price }],
    })
  })
})

const sonnetCost = Effect.fn(function* (
  account: AccountInfo,
  env?: Record<string, string>,
  settings?: Record<string, unknown>,
) {
  const onConnect = FakeClaude.expectStartup({ account })
  const claude = FakeClaude.make([onConnect])
  yield* addPlugin(FakeIO.make({ claude, env }))
  if (settings) {
    const providers = yield* Provider.Service
    yield* providers.transform((editor) => {
      editor.update(ClaudeProvider.ID, (provider) => {
        provider.settings = settings
      })
    })
  }
  yield* connect
  yield* Effect.promise(() => claude.reached(onConnect))
  const models = yield* eventually(claudeModels, (models) => models.length > 0)
  claude.check()
  return find(models, "sonnet").cost
})

const subscriptionModels = Effect.fn(function* () {
  const onConnect = FakeClaude.expectStartup({ account: { subscriptionType: "Claude Team", apiProvider: "firstParty" } })
  const claude = FakeClaude.make([onConnect])
  yield* addPlugin(FakeIO.make({ claude }))
  yield* connect
  yield* Effect.promise(() => claude.reached(onConnect))
  const models = yield* eventually(claudeModels, (models) => models.length > 0)
  claude.check()
  return models
})

describe("ClaudeAgentPlugin", () => {
  it.live("skips where opencode cannot start local processes", () =>
    Effect.gen(function* () {
      const claude = FakeClaude.make([])
      yield* addPlugin(FakeIO.make({ claude })).pipe(Effect.provideService(Environment.Service, Environment.bare()))
      const providers = yield* Provider.Service
      const integrations = yield* Integration.Service
      expect(yield* providers.get(ClaudeProvider.ID)).toBeUndefined()
      expect(yield* integrations.get(integrationID)).toBeUndefined()
    }),
  )
})

describe("ClaudeAgentPlugin models", () => {
  it.live("starts without models or a claude run, and connecting fills and saves the list", () =>
    Effect.gen(function* () {
      const onConnect = FakeClaude.expectStartup()
      const claude = FakeClaude.make([onConnect])
      yield* addPlugin(FakeIO.make({ claude }))
      expect(yield* claudeModels).toEqual([])
      expect(claude.runs).toHaveLength(0)

      yield* connect
      yield* Effect.promise(() => claude.reached(onConnect))
      const models = yield* eventually(claudeModels, (models) => models.length > 0)
      expect(models.map((model) => model.id)).not.toContain("default")
      const sonnet = find(models, "sonnet")
      expect(sonnet.variants).toContainEqual({ id: Model.VariantID.make("high"), settings: { effort: "high" } })
      expect(sonnet.limit).toEqual({ context: 1_000_000, output: 0 })
      expect(find(models, "haiku").family).toBe(Model.Family.make("claude-haiku"))
      for (const model of models) {
        expect(model.cost).toEqual([])
        expect(model.capabilities.input).toEqual(["text", "image", "pdf"])
      }
      const store = yield* storage
      expect(yield* store.get("models")).toHaveProperty("models.length", models.length)
      claude.check()
    }),
  )

  it.live("lists the version an alias stands for as a model of its own, after the aliases, from what Claude reports", () =>
    Effect.gen(function* () {
      const claude = FakeClaude.make([FakeClaude.expectStartup()])
      yield* addPlugin(FakeIO.make({ claude }))
      yield* connect
      const models = yield* eventually(claudeModels, (models) => models.some((model) => model.id === "sonnet"))
      const saved = (yield* (yield* storage).get("models")) as {
        models: ReadonlyArray<{ id: string; name: string; resolvedModel?: string; hidden?: boolean }>
      }
      const aliases = saved.models.filter((model) => model.resolvedModel !== undefined && model.resolvedModel !== model.id && !model.hidden)
      expect(aliases.length).toBeGreaterThan(0)
      const ids = models.map((model) => String(model.id))
      for (const alias of aliases) {
        const explicit = find(models, String(alias.resolvedModel))
        expect(explicit.status).toBe("active")
        expect(explicit.name).toBe(`${alias.name} (${alias.resolvedModel})`)
        expect(find(models, alias.id).status).toBe("active")
        expect(ids.indexOf(alias.id)).toBeLessThan(ids.indexOf(String(alias.resolvedModel)))
      }
      // The import and the roles ask the catalog, which lists them (Model.available is what the plugin host's `model.list` answers).
      const available = (yield* (yield* Model.Service).available()).map((model) => String(model.id))
      for (const alias of aliases) expect(available).toContain(String(alias.resolvedModel))
      claude.check()
    }),
  )

  it.live("a second check refreshes the explicit rows, and retires the one an alias has moved on from", () =>
    Effect.gen(function* () {
      const store = yield* storage
      yield* store.set("models", {
        models: [
          { id: "sonnet", name: "Sonnet 5.4", efforts: [], resolvedModel: "claude-sonnet-5-4" },
          { id: "claude-sonnet-5-4", name: "Sonnet 5.4 (claude-sonnet-5-4)", efforts: [], resolvedModel: "claude-sonnet-5-4" },
          { id: "claude-sonnet-5-5", name: "stale name", efforts: [], contextWindow: 123_456, resolvedModel: "claude-sonnet-5-5" },
        ],
      })
      const claude = FakeClaude.make([FakeClaude.expectStartup()])
      yield* addPlugin(FakeIO.make({ claude }))
      yield* connect
      const models = yield* eventually(claudeModels, (models) => models.some((model) => model.id === "haiku"))
      const sonnet = find(models, "sonnet")
      const current = find(models, "claude-sonnet-5-5")
      expect(current.status).toBe("active")
      expect(current.name).toBe(`${sonnet.name} (claude-sonnet-5-5)`)
      expect(find(models, "claude-sonnet-5-4").status).toBe("deprecated")
      claude.check()
    }),
  )

  it.live("keeps every saved model ID usable when Claude Code lists a model under another name", () =>
    Effect.gen(function* () {
      const store = yield* storage
      yield* store.set("models", {
        models: [
          // The recorded list calls this model `fable`
          { id: "claude-fable-5-1", name: "Fable 5.1", efforts: [], resolvedModel: "claude-fable-5-1" },
          // and lists Sonnet 5 under its own ID, next to a `sonnet` that has moved to a newer version
          { id: "sonnet", name: "Sonnet 5", efforts: [], resolvedModel: "claude-sonnet-5" },
          { id: "claude-retired", name: "Retired", efforts: [] },
        ],
      })
      const claude = FakeClaude.make([FakeClaude.expectStartup()])
      yield* addPlugin(FakeIO.make({ claude }))
      yield* connect
      const models = yield* eventually(claudeModels, (models) => models.some((model) => model.id === "haiku"))
      expect(find(models, "claude-fable-5-1").status).toBe("active")
      expect(find(models, "fable").status).toBe("deprecated")
      expect(find(models, "claude-sonnet-5").status).toBe("active")
      expect(find(models, "claude-retired").status).toBe("deprecated")
      claude.check()
    }),
  )

  it.live("keeps the IDs another project folder saved after this one loaded", () =>
    Effect.gen(function* () {
      const store = yield* storage
      const haiku = { id: "haiku", name: "Haiku", efforts: [] }
      yield* store.set("models", { models: [haiku] })
      const claude = FakeClaude.make([FakeClaude.expectStartup()])
      yield* addPlugin(FakeIO.make({ claude }))
      yield* store.set("models", { models: [haiku, { id: "claude-elsewhere", name: "Elsewhere", efforts: [] }] })
      yield* connect
      const models = yield* eventually(claudeModels, (models) => models.some((model) => model.id === "sonnet"))
      expect(find(models, "claude-elsewhere").status).toBe("deprecated")
      claude.check()
    }),
  )

  it.live("starts with the saved list and its prices without running claude", () =>
    Effect.gen(function* () {
      const store = yield* storage
      const opus = "us.anthropic.claude-opus-4-6-v1[1m]"
      yield* store.set("models", {
        priceSource: "amazon-bedrock",
        models: [{ id: opus, name: "Opus", efforts: ["high"], contextWindow: 1_000_000, resolvedModel: opus }],
      })
      yield* listPrice(Provider.ID.amazonBedrock, "us.anthropic.claude-opus-4-6-v1")
      yield* connect
      const claude = FakeClaude.make([])
      yield* addPlugin(FakeIO.make({ claude }))
      const models = yield* claudeModels
      expect(models.map((model) => String(model.id))).toEqual([opus])
      expect(find(models, opus).limit.context).toBe(1_000_000)
      expect(find(models, opus).cost).toEqual(price)
      expect(claude.runs).toHaveLength(0)
    }),
  )

  it.live("shows no cost for a subscription", () =>
    Effect.gen(function* () {
      yield* listPrice(Provider.ID.anthropic, "claude-sonnet-5-5")
      expect(yield* sonnetCost({ subscriptionType: "Claude Team", apiProvider: "firstParty" })).toEqual([])
    }),
  )

  it.live("gives a subscription Anthropic's list price to compare models by, and still no cost", () =>
    Effect.gen(function* () {
      yield* listPrice(Provider.ID.anthropic, "claude-sonnet-5-5")
      const models = yield* subscriptionModels()
      for (const id of ["sonnet", "claude-sonnet-5-5"]) {
        expect(find(models, id).cost).toEqual([])
        expect(find(models, id).experimental?.listCost).toEqual(price)
      }
    }),
  )

  it.live("leaves a subscription model unpriced when Anthropic lists no price for it", () =>
    Effect.gen(function* () {
      const models = yield* subscriptionModels()
      expect(find(models, "sonnet").cost).toEqual([])
      expect(find(models, "sonnet").experimental?.listCost).toBeUndefined()
    }),
  )

  it.live("shows Anthropic's prices for an API key login", () =>
    Effect.gen(function* () {
      yield* listPrice(Provider.ID.anthropic, "claude-sonnet-5-5")
      expect(yield* sonnetCost(apiKey)).toEqual(price)
    }),
  )

  it.live("shows no cost through a custom base URL, which bills in its own way", () =>
    Effect.gen(function* () {
      yield* listPrice(Provider.ID.anthropic, "claude-sonnet-5-5")
      expect(yield* sonnetCost(apiKey, undefined, { baseURL: "https://gateway.example" })).toEqual([])
    }),
  )

  it.live("a base URL in the shell is ignored, so the models are priced as before", () =>
    Effect.gen(function* () {
      yield* listPrice(Provider.ID.anthropic, "claude-sonnet-5-5")
      expect(yield* sonnetCost(apiKey, { ANTHROPIC_BASE_URL: "https://gateway.example" })).toEqual(price)
    }),
  )

  it.live("a base URL in the shell counts when the option passes it on to Claude", () =>
    Effect.gen(function* () {
      yield* listPrice(Provider.ID.anthropic, "claude-sonnet-5-5")
      expect(yield* sonnetCost(apiKey, { ANTHROPIC_BASE_URL: "https://gateway.example" }, { useEnvironment: true })).toEqual([])
    }),
  )

  it.live("shows a cloud account its cloud's prices", () =>
    Effect.gen(function* () {
      yield* listPrice(Provider.ID.googleVertex, "claude-sonnet-5-5@default")
      expect(yield* sonnetCost({ apiProvider: "vertex" })).toEqual(price)
    }),
  )

  it.live("ignores a malformed saved list and checks claude when already connected", () =>
    Effect.gen(function* () {
      const store = yield* storage
      yield* store.set("models", [{ id: 1 }])
      yield* connect
      const atStart = FakeClaude.expectStartup()
      const claude = FakeClaude.make([atStart])
      yield* addPlugin(FakeIO.make({ claude }))
      yield* Effect.promise(() => claude.reached(atStart))
      yield* eventually(claudeModels, (models) => models.some((model) => model.id === "sonnet"))
      claude.check()
    }),
  )

  it.live("binds chats to plugin storage, and checks context sizes for models a chat reports without one", () =>
    Effect.gen(function* () {
      const store = yield* storage
      yield* store.set("models", { models: [{ id: "haiku", name: "Haiku", efforts: [], contextWindow: 123_456 }] })
      yield* connect
      const claude = FakeClaude.make(
        [FakeClaude.expectStartup(), FakeClaude.expectTurn(), FakeClaude.expectInterrupt()],
        { probes: true },
      )
      const registry = yield* addPlugin(FakeIO.make({ claude }))

      const aisdk = yield* AISDK.Service
      const sdk = yield* aisdk.runSDK({
        model: Model.Info.make({
          ...Model.Info.default(ClaudeProvider.ID, haiku.id),
          modelID: haiku.id,
          package: Provider.aisdk(ClaudeProvider.PACKAGE),
        }),
        package: ClaudeProvider.PACKAGE,
        options: {},
      })
      const model: LanguageModelV3 = sdk.sdk.languageModel("haiku")
      const result = yield* Effect.promise(() =>
        model.doStream({
          prompt: TestSessions.prompt("Remember the marker COPPER-OTTER. Reply only with that marker."),
          headers: { [RequestKind.SESSION_HEADER]: "session-a", [RequestKind.HEADER]: "primary" },
        }),
      )
      expect(TestSessions.text(yield* Effect.promise(() => TestSessions.collect(result.stream)))).toBe("COPPER-OTTER")
      expect(yield* store.get("sessions/session-a")).toMatchObject({ claudeSessionID: expect.any(String) })

      yield* eventually(claudeModels, (models) =>
        models.some((model) => model.id === "sonnet" && model.limit.context === 1_000_000),
      )
      yield* registry.close()
      claude.check()
    }),
  )
})

const claudeMetadata = Effect.gen(function* () {
  const integrations = yield* Integration.Service
  return (yield* integrations.get(integrationID))?.metadata
})

// The UI only says "runs on your Claude subscription" when nothing sends the chats to an API account, and says so when
// something does. The integration's metadata carries that, plus the one account folder molly uses.
describe("ClaudeAgentPlugin billing and account note", () => {
  const login: AccountInfo = { apiProvider: "firstParty", tokenSource: "claude.ai", subscriptionType: "max" }

  it.live("reports the subscription once Claude Code is signed in with its own login", () =>
    Effect.gen(function* () {
      const onConnect = FakeClaude.expectStartup({ account: login })
      const claude = FakeClaude.make([onConnect])
      yield* addPlugin(FakeIO.make({ claude }))
      yield* connect
      const metadata = yield* eventually(claudeMetadata, (metadata) => metadata?.billing !== undefined)
      expect(metadata).toEqual({ billing: "subscription" })
      claude.check()
    }),
  )

  it.live("reports an API account when the shell has a key and the option passes it on, before and after the login check", () =>
    Effect.gen(function* () {
      const onConnect = FakeClaude.expectStartup({ account: login })
      const claude = FakeClaude.make([onConnect])
      yield* addPlugin(FakeIO.make({ claude, env: { ANTHROPIC_API_KEY: "sk-test" } }))
      const providers = yield* Provider.Service
      yield* providers.transform((editor) => {
        editor.update(ClaudeProvider.ID, (provider) => {
          provider.settings = { useEnvironment: true }
        })
      })
      yield* connect
      yield* Effect.promise(() => claude.reached(onConnect))
      yield* eventually(claudeModels, (models) => models.length > 0)
      expect(yield* eventually(claudeMetadata, (metadata) => metadata?.billing !== undefined)).toEqual({
        billing: "api",
        envNames: ["ANTHROPIC_API_KEY"],
        envUsed: true,
      })
      claude.check()
    }),
  )

  it.live("a key in the shell is ignored by default: the subscription, with the names set for the warning", () =>
    Effect.gen(function* () {
      const onConnect = FakeClaude.expectStartup({ account: login })
      const claude = FakeClaude.make([onConnect])
      yield* addPlugin(FakeIO.make({ claude, env: { ANTHROPIC_API_KEY: "sk-test", ANTHROPIC_BASE_URL: "https://gateway.example" } }))
      yield* connect
      yield* Effect.promise(() => claude.reached(onConnect))
      const metadata = yield* eventually(claudeMetadata, (metadata) => metadata?.billing !== undefined)
      expect(metadata).toEqual({ billing: "subscription", envNames: ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"] })
      // The names only: a value never reaches the metadata.
      expect(JSON.stringify(metadata)).not.toContain("sk-test")
      claude.check()
    }),
  )

  it.live("reports an API account when the provider settings carry a key, a token or a base URL", () =>
    Effect.gen(function* () {
      for (const settings of [{ apiKey: "k" }, { authToken: "t" }, { baseURL: "https://gateway.example" }]) {
        const onConnect = FakeClaude.expectStartup({ account: login })
        const claude = FakeClaude.make([onConnect])
        yield* addPlugin(FakeIO.make({ claude }))
        const providers = yield* Provider.Service
        yield* providers.transform((editor) => {
          editor.update(ClaudeProvider.ID, (provider) => {
            provider.settings = settings
          })
        })
        yield* connect
        yield* Effect.promise(() => claude.reached(onConnect))
        const metadata = yield* eventually(claudeMetadata, (metadata) => metadata?.billing !== undefined)
        expect(metadata?.billing, JSON.stringify(settings)).toBe("api")
        return
      }
    }),
  )

  it.live("names the one account folder and counts the ignored ones", () =>
    Effect.gen(function* () {
      const a = path.resolve("/accounts/a")
      const b = path.resolve("/accounts/b")
      const c = path.resolve("/accounts/c")
      const onConnect = FakeClaude.expectStartup({ account: login })
      const claude = FakeClaude.make([onConnect])
      yield* addPlugin(FakeIO.make({ claude }))
      const providers = yield* Provider.Service
      yield* providers.transform((editor) => {
        editor.update(ClaudeProvider.ID, (provider) => {
          provider.settings = { configDir: [a, b, c] }
        })
      })
      yield* connect
      const metadata = yield* eventually(claudeMetadata, (metadata) => metadata?.billing !== undefined)
      expect(metadata).toEqual({ billing: "subscription", configDir: a, ignoredConfigDirs: 2 })
      claude.check()
    }),
  )
})

describe("ClaudeAgentPlugin single account", () => {
  // molly never rotates a refused chat to another Claude account: the real aisdk hook cuts a configDir list to one folder.
  it.live("a usage limit is shown as the error it is, with a list of config folders set", () =>
    Effect.gen(function* () {
      yield* connect
      const first = path.resolve("/accounts/a")
      const second = path.resolve("/accounts/b")
      const claude = FakeClaude.make([FakeClaude.expectStartup(), limitTurn(), FakeClaude.expectInterrupt()], {
        probes: true,
      })
      const registry = yield* addPlugin(FakeIO.make({ claude }))
      const aisdk = yield* AISDK.Service
      const sdk = yield* aisdk.runSDK({
        model: Model.Info.make({
          ...Model.Info.default(ClaudeProvider.ID, haiku.id),
          modelID: haiku.id,
          package: Provider.aisdk(ClaudeProvider.PACKAGE),
        }),
        package: ClaudeProvider.PACKAGE,
        options: { configDir: [first, second] },
      })
      const model: LanguageModelV3 = sdk.sdk.languageModel("haiku")
      const result = yield* Effect.promise(() =>
        model.doStream({
          prompt: TestSessions.prompt("Remember the marker COPPER-OTTER. Reply only with that marker."),
          headers: { [RequestKind.SESSION_HEADER]: "session-a", [RequestKind.HEADER]: "primary" },
        }),
      )
      const parts = yield* Effect.promise(() => TestSessions.collect(result.stream))
      expect(parts.at(-1)?.type).toBe("error")
      expect(claude.runs.map((run) => run.env.CLAUDE_CONFIG_DIR)).toEqual([first])
      yield* registry.close()
      claude.check()
    }),
  )
})

describe("ClaudeAgentPlugin deleted sessions", () => {
  it.live("deleting a session stops its process and removes what was saved for it", () =>
    Effect.gen(function* () {
      const store = yield* storage
      const claude = FakeClaude.make(
        [FakeClaude.expectStartup(), FakeClaude.expectTurn(), FakeClaude.expectInterrupt()],
        { probes: true },
      )
      yield* addPlugin(FakeIO.make({ claude }))
      const location = yield* Location.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({ location: { directory: location.directory } })
      const aisdk = yield* AISDK.Service
      const sdk = yield* aisdk.runSDK({
        model: Model.Info.make({
          ...Model.Info.default(ClaudeProvider.ID, haiku.id),
          modelID: haiku.id,
          package: Provider.aisdk(ClaudeProvider.PACKAGE),
        }),
        package: ClaudeProvider.PACKAGE,
        options: {},
      })
      const model: LanguageModelV3 = sdk.sdk.languageModel("haiku")
      const result = yield* Effect.promise(() =>
        model.doStream({
          prompt: TestSessions.prompt("Remember the marker COPPER-OTTER. Reply only with that marker."),
          headers: { [RequestKind.SESSION_HEADER]: session.id, [RequestKind.HEADER]: "primary" },
        }),
      )
      yield* Effect.promise(() => TestSessions.collect(result.stream))
      yield* store.set(`sessions/${session.id}:/claude-work`, { claudeSessionID: "other-folder" })
      yield* store.set(`accounts/${session.id}`, "/claude-work")

      yield* sessions.remove(session.id)
      yield* Effect.promise(() => claude.runs[0]!.closed)
      yield* eventually(store.scan({ prefix: "" }), (saved) => saved.entries.every((entry) => entry.key === "models"))
      claude.check()
    }),
  )
})

describe("ClaudeAgentPlugin idle subagents", () => {
  it.live("a subagent's process stops once it goes idle with no background work left", () =>
    Effect.gen(function* () {
      const claude = FakeClaude.make(
        [
          FakeClaude.expectStartup(),
          FakeClaude.expectTurn(),
          FakeClaude.expectTurn({ index: 1 }),
          FakeClaude.expectInterrupt(),
        ],
        { probes: true },
      )
      yield* addPlugin(FakeIO.make({ claude }))
      const location = yield* Location.Service
      const sessions = yield* Session.Service
      const hooks = yield* PluginHooks.Service
      const parent = yield* sessions.create({ location: { directory: location.directory } })
      const child = yield* sessions.create({ parentID: parent.id })
      const aisdk = yield* AISDK.Service
      const sdk = yield* aisdk.runSDK({
        model: Model.Info.make({
          ...Model.Info.default(ClaudeProvider.ID, haiku.id),
          modelID: haiku.id,
          package: Provider.aisdk(ClaudeProvider.PACKAGE),
        }),
        package: ClaudeProvider.PACKAGE,
        options: {},
      })
      const model: LanguageModelV3 = sdk.sdk.languageModel("haiku")
      const reply = (prompt: LanguageModelV3Prompt) =>
        Effect.promise(() =>
          model
            .doStream({ prompt, headers: { [RequestKind.SESSION_HEADER]: child.id, [RequestKind.HEADER]: "primary" } })
            .then((result) => TestSessions.collect(result.stream)),
        )
      yield* reply(TestSessions.prompt("Remember the marker COPPER-OTTER. Reply only with that marker."))

      // Its shell will wake it again, so the next request reaches the same process.
      yield* hooks.trigger("session", "experimental.idle", {
        sessionID: child.id,
        background: [{ kind: "shell", sessionID: child.id, shellID: "shell-a", command: "sleep 60" }],
      })
      yield* reply(TestSessions.followup())
      expect(claude.runs).toHaveLength(1)

      // The idle timeout is minutes away, so only the idle hook can have stopped it.
      yield* hooks.trigger("session", "experimental.idle", { sessionID: child.id, background: [] })
      yield* Effect.promise(() => claude.runs[0]!.closed)
      claude.check()
    }),
  )
})

describe("ClaudeAgentPlugin connection", () => {
  it.live("connecting without claude installed asks the user to install it", () =>
    Effect.gen(function* () {
      const claude = FakeClaude.make([])
      yield* addPlugin({ ...FakeIO.make({ claude }), which: () => undefined })
      yield* connect
      const status = yield* eventually(connectionStatus, (status) => status !== undefined)
      expect(status).toMatchObject({ status: "needs_auth", url: "https://code.claude.com/docs/en/setup" })
      expect(yield* claudeModels).toEqual([])
      expect(claude.runs).toHaveLength(0)
    }),
  )

  it.live("connecting while logged out of claude asks the user to sign in", () =>
    Effect.gen(function* () {
      const onConnect = FakeClaude.expectStartup({ recording: "startup-logged-out" })
      const claude = FakeClaude.make([onConnect])
      yield* addPlugin(FakeIO.make({ claude }))
      yield* connect
      yield* Effect.promise(() => claude.reached(onConnect))
      const status = yield* eventually(connectionStatus, (status) => status !== undefined)
      expect(status).toMatchObject({ status: "needs_auth", message: expect.stringContaining("claude auth login") })
      claude.check()
    }),
  )

  it.live("connecting with an old claude still lists its models", () =>
    Effect.gen(function* () {
      const onConnect = FakeClaude.expectStartup()
      onConnect.reply.claude_code_version = "2.1.247"
      const claude = FakeClaude.make([onConnect])
      yield* addPlugin(FakeIO.make({ claude }))
      yield* connect
      yield* eventually(claudeModels, (models) => models.length > 0)
      expect(yield* connectionStatus).toBeUndefined()
      claude.check()
    }),
  )
})

describe("ClaudeAgentPlugin session hooks", () => {
  const hookEvent = (sessionID: Session.ID, agent = "build") => ({
    sessionID,
    agent: Agent.ID.make(agent),
    model: haiku,
    system: [] as SystemPart[],
    messages: [] as Message[],
    options: { maxTokens: 32_000 } as Record<string, unknown>,
    tools: {},
  })

  const newSession = Effect.gen(function* () {
    const location = yield* Location.Service
    const sessions = yield* Session.Service
    return yield* sessions.create({ location: { directory: location.directory } })
  })

  // molly: Claude Agent's system-part hooks are a plugin of their own, registered after the model optimizers.
  const addSystemParts = Effect.gen(function* () {
    const host = yield* PluginHost.make(yield* Plugin.Service, ClaudeSystemParts.Plugin.id)
    yield* ClaudeSystemParts.Plugin.effect(host)
  })

  const addAgents = Effect.gen(function* () {
    const agents = yield* Agent.Service
    yield* agents.transform((editor) => {
      editor.update(Agent.ID.make("reviewer"), (info) => {
        info.system = "You review code."
      })
      // The test layer has no built-in agents, so add a build agent without a system prompt.
      editor.update(Agent.ID.make("build"), () => {})
    })
  })

  it.live("tags requests by kind, and marks a fork's primary requests with its source", () =>
    Effect.gen(function* () {
      yield* addPlugin(FakeIO.make({ claude: FakeClaude.make([]) }))
      const sessions = yield* Session.Service
      const hooks = yield* PluginHooks.Service
      const source = yield* newSession
      yield* sessions.prompt({ sessionID: source.id, text: "Fork context", resume: false })
      yield* SessionInbox.promote((yield* Database.Service).db, yield* Bus.Service, source.id, "steer")
      const fork = yield* sessions.fork({ sessionID: source.id })

      const request = (sessionID: Session.ID, kind: "primary" | "title") =>
        hooks.trigger("session", "model.request", {
          sessionID,
          agent: Agent.ID.make("build"),
          model: haiku,
          kind,
          headers: {},
        })
      expect((yield* request(source.id, "primary")).headers).toEqual({ [RequestKind.HEADER]: "primary" })
      expect((yield* request(fork.id, "primary")).headers).toEqual({
        [RequestKind.HEADER]: "primary",
        [RequestKind.FORK_HEADER]: source.id,
      })
      expect((yield* request(fork.id, "title")).headers).toEqual({ [RequestKind.HEADER]: "title" })
    }),
  )

  it.live("leaves the output budget to Claude and keeps tool error flags", () =>
    Effect.gen(function* () {
      yield* addPlugin(FakeIO.make({ claude: FakeClaude.make([]) }))
      yield* addAgents
      const hooks = yield* PluginHooks.Service
      const session = yield* newSession
      const event = hookEvent(session.id)
      event.messages = [
        Message.tool({ id: "call-1", name: "bash", result: { error: { type: "aborted" } }, resultType: "error" }),
        Message.tool({ id: "call-2", name: "bash", result: "exit 1", resultType: "error" }),
        Message.tool({ id: "call-3", name: "bash", result: "ok" }),
      ]
      const context = yield* hooks.trigger("session", "context", event)
      expect(context.options.maxTokens).toBeUndefined()
      const flags: unknown[] = []
      for (const message of context.messages) {
        const part = message.content[0]
        flags.push(part && "providerMetadata" in part ? part.providerMetadata?.[ClaudeProvider.ID] : undefined)
      }
      expect(flags).toEqual([
        { toolError: true, toolAborted: true },
        { toolError: true, toolAborted: false },
        undefined,
      ])

      // Compaction keeps OpenCode's summary budget.
      const compaction = yield* hooks.trigger("session", "compaction", hookEvent(session.id))
      expect(compaction.options.maxTokens).toBe(32_000)
    }),
  )

  // molly: the session's system parts are appended to Claude Code's preset. The stock base part would clash with it, so it
  // is emptied (Molly's prompt plugin writes its blocks for the preset there later); an agent's own `system` stays.
  it.live("empties the stock base part on every kind of request, and keeps an agent's own system", () =>
    Effect.gen(function* () {
      yield* addPlugin(FakeIO.make({ claude: FakeClaude.make([]) }))
      yield* addSystemParts
      yield* addAgents
      const hooks = yield* PluginHooks.Service
      const session = yield* newSession
      for (const kind of ["context", "generate", "compaction"] as const) {
        const stock = hookEvent(session.id, "build")
        stock.system = [SystemPart.make("STOCK-PROMPT"), SystemPart.make("ROLE")]
        const built = yield* hooks.trigger("session", kind, stock)
        expect(built.system.map((part) => part.text)).toEqual(["", "ROLE"])
        const own = hookEvent(session.id, "reviewer")
        own.system = [SystemPart.make("You review code."), SystemPart.make("ROLE")]
        const reviewed = yield* hooks.trigger("session", kind, own)
        expect(reviewed.system.map((part) => part.text)).toEqual(["You review code.", "ROLE"])
        expect(Object.keys(reviewed.options).filter((key) => key.startsWith("claudeCode"))).toEqual([])
      }
    }),
  )

  it.live("takes out the date and environment Claude Code writes itself, keeping what a plugin added after them", () =>
    Effect.gen(function* () {
      yield* addPlugin(FakeIO.make({ claude: FakeClaude.make([]) }))
      yield* addSystemParts
      yield* addAgents
      const hooks = yield* PluginHooks.Service
      const event = hookEvent((yield* newSession).id, "reviewer")
      const instructions = [
        { key: "core/skill-guidance", text: "SKILLS" },
        { key: "core/date", text: "DATE" },
        { key: "core/environment", text: "ENVIRONMENT" },
        { key: "api/deploy-target", text: "ENTRY" },
      ]
      event.system = [
        SystemPart.make("You review code."),
        {
          ...SystemPart.make(instructions.map((item) => item.text).join("\n\n") + "\n\nLINKS-GUIDANCE"),
          metadata: { experimental: { instructions } },
        },
        SystemPart.make("PLUGIN-PART"),
      ]
      const context = yield* hooks.trigger("session", "context", event)
      expect(context.system.map((part) => part.text)).toEqual([
        "You review code.",
        "SKILLS\n\nENTRY\n\nLINKS-GUIDANCE",
        "PLUGIN-PART",
      ])
    }),
  )

  it.live("never retries a turn, since Claude Code already retries API failures", () =>
    Effect.gen(function* () {
      yield* addPlugin(FakeIO.make({ claude: FakeClaude.make([]) }))
      const hooks = yield* PluginHooks.Service
      const session = yield* newSession
      const event = yield* hooks.trigger("session", "retry", {
        sessionID: session.id,
        agent: Agent.ID.make("build"),
        model: haiku,
        error: { type: "provider", message: "Anthropic is overloaded (529)" },
        attempt: 1,
        decision: { retry: true, delay: 1000 },
      })
      expect(event.decision).toEqual({ retry: false })
    }),
  )
})

describe("ClaudeAgentPlugin provider config", () => {
  it.live("passes the configured connection to Claude Code, for the login check and for chats", () =>
    Effect.gen(function* () {
      // The login check is answered by `probes`, so the script is only the chat
      const claude = FakeClaude.make(
        [FakeClaude.expectStartup(), FakeClaude.expectTurn(), FakeClaude.expectInterrupt()],
        { probes: true },
      )
      const registry = yield* addPlugin(
        FakeIO.make({ claude, env: { ANTHROPIC_BASE_URL: "https://from-shell.example" } }),
      )
      const providers = yield* Provider.Service
      yield* providers.transform((editor) => {
        editor.update(ClaudeProvider.ID, (provider) => {
          provider.settings = {
            baseURL: "https://gateway.example",
            authToken: "config-token",
            headerTimeout: 60000,
            chunkTimeout: 600000,
          }
          provider.headers = { "X-Team": "core" }
          provider.body = { metadata: { user_id: "dan" } }
        })
        editor.models.update(ClaudeProvider.ID, haiku.id, (model) => {
          model.settings = { baseURL: "https://haiku-gateway.example", configDir: "~/.claude-work" }
          model.headers = { "X-Model": "haiku" }
        })
      })
      yield* connect
      yield* eventually(claudeModels, (models) => models.some((model) => model.id === "sonnet"))

      const check = claude.runs[0]!.env
      expect(check.ANTHROPIC_BASE_URL).toBe("https://gateway.example")
      expect(check.ANTHROPIC_AUTH_TOKEN).toBe("config-token")
      expect(check.API_TIMEOUT_MS).toBe("60000")
      expect(check.CLAUDE_STREAM_IDLE_TIMEOUT_MS).toBe("600000")
      expect(check.ANTHROPIC_CUSTOM_HEADERS).toBe("X-Team: core")
      expect(check.CLAUDE_CODE_EXTRA_BODY).toBe(JSON.stringify({ metadata: { user_id: "dan" } }))

      const models = yield* Model.Service
      const aisdk = yield* AISDK.Service
      const model = yield* models.get(ClaudeProvider.ID, haiku.id)
      if (!model) throw new Error("Expected the haiku model")
      const language = yield* aisdk.language(model)
      const result = yield* Effect.promise(() =>
        language.doStream({
          prompt: TestSessions.prompt("Remember the marker COPPER-OTTER. Reply only with that marker."),
          headers: { [RequestKind.SESSION_HEADER]: "session-a", [RequestKind.HEADER]: "primary" },
        }),
      )
      expect(TestSessions.text(yield* Effect.promise(() => TestSessions.collect(result.stream)))).toBe("COPPER-OTTER")

      // Model settings override the provider's, and only configured headers are sent, not opencode's own
      const chat = claude.runs.find((run) => run.args.includes("--include-partial-messages"))!.env
      expect(chat.ANTHROPIC_BASE_URL).toBe("https://haiku-gateway.example")
      expect(chat.CLAUDE_CONFIG_DIR).toBe(path.join(os.homedir(), ".claude-work"))
      expect(chat.ANTHROPIC_AUTH_TOKEN).toBe("config-token")
      expect(chat.ANTHROPIC_CUSTOM_HEADERS).toBe("X-Team: core\nX-Model: haiku")
      expect(chat.CLAUDE_CODE_EXTRA_BODY).toBe(JSON.stringify({ metadata: { user_id: "dan" } }))
      yield* registry.close()
      claude.check()
    }),
  )

  it.live("runs the default folder without naming it, so Claude Code keeps its usual state file", () =>
    Effect.gen(function* () {
      const claude = FakeClaude.make(
        [FakeClaude.expectStartup(), FakeClaude.expectTurn(), FakeClaude.expectInterrupt()],
        { probes: true },
      )
      const registry = yield* addPlugin(FakeIO.make({ claude }))
      const providers = yield* Provider.Service
      yield* providers.transform((editor) => {
        editor.update(ClaudeProvider.ID, (provider) => {
          provider.settings = { configDir: "~/.claude" }
        })
      })
      yield* connect
      yield* eventually(claudeModels, (models) => models.some((model) => model.id === "sonnet"))
      const models = yield* Model.Service
      const aisdk = yield* AISDK.Service
      const model = yield* models.get(ClaudeProvider.ID, haiku.id)
      if (!model) throw new Error("Expected the haiku model")
      const language = yield* aisdk.language(model)
      const result = yield* Effect.promise(() =>
        language.doStream({
          prompt: TestSessions.prompt("Remember the marker COPPER-OTTER. Reply only with that marker."),
          headers: { [RequestKind.SESSION_HEADER]: "session-a", [RequestKind.HEADER]: "primary" },
        }),
      )
      expect(TestSessions.text(yield* Effect.promise(() => TestSessions.collect(result.stream)))).toBe("COPPER-OTTER")
      expect(claude.runs.map((run) => run.env.CLAUDE_CONFIG_DIR)).toEqual([undefined, undefined])
      yield* registry.close()
      claude.check()
    }),
  )

  const hostSession = {
    CLAUDE_CODE_SESSION_ID: "other-session",
    CLAUDE_CODE_MESSAGING_TOKEN: "other-token",
    CLAUDE_CODE_ENTRYPOINT: "claude-desktop",
    CLAUDE_AGENT_SDK_VERSION: "0.0.0",
    CLAUDE_PID: "123",
    CLAUDE_EFFORT: "max",
    CLAUDE_PREVIEW_PORT: "9",
    CLAUDECODE: "1",
  }
  const hostAnthropic = { ANTHROPIC_BASE_URL: "https://from-shell.example", ANTHROPIC_API_KEY: "sk-shell", ANTHROPIC_AUTH_TOKEN: "tok-shell" }

  it.live("starts Claude without the session and the Anthropic settings of the shell molly was started from", () =>
    Effect.gen(function* () {
      const onConnect = FakeClaude.expectStartup()
      const claude = FakeClaude.make([onConnect])
      yield* addPlugin(FakeIO.make({ claude, env: { ...hostSession, ...hostAnthropic, PATH: "/bin", HOME: "/h" } }))
      yield* connect
      yield* Effect.promise(() => claude.reached(onConnect))
      const env = claude.runs[0]!.env
      // The SDK sets a few of its own (the entrypoint label, its version); the host session's value never survives.
      for (const [name, value] of Object.entries(hostSession)) expect(env[name], name).not.toBe(value)
      for (const name of Object.keys(hostAnthropic)) expect(env[name], name).toBeUndefined()
      // the entrypoint is the SDK's own label, never the host session's (#22)
      expect(env.CLAUDE_CODE_ENTRYPOINT).toBe("sdk-ts")
      for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_MESSAGING_TOKEN", "CLAUDE_PID", "CLAUDE_EFFORT", "CLAUDE_PREVIEW_PORT", "CLAUDECODE"]) {
        expect(env[name], name).toBeUndefined()
      }
      // what the user's own tools need, and what molly sets itself, stays
      expect(env.PATH).toBe("/bin")
      expect(env.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe("1")
      expect(env.ANTHROPIC_CUSTOM_HEADERS).toBeUndefined()
      expect(env.CLAUDE_CODE_EXTRA_BODY).toBeUndefined()
      claude.check()
    }),
  )

  it.live("with the option on, the Anthropic settings of the shell go through, and the session still does not", () =>
    Effect.gen(function* () {
      const onConnect = FakeClaude.expectStartup()
      const claude = FakeClaude.make([onConnect])
      yield* addPlugin(FakeIO.make({ claude, env: { ...hostSession, ...hostAnthropic } }))
      const providers = yield* Provider.Service
      yield* providers.transform((editor) => {
        editor.update(ClaudeProvider.ID, (provider) => {
          provider.settings = { useEnvironment: true }
        })
      })
      yield* connect
      yield* Effect.promise(() => claude.reached(onConnect))
      const env = claude.runs[0]!.env
      expect(env.ANTHROPIC_BASE_URL).toBe("https://from-shell.example")
      expect(env.ANTHROPIC_API_KEY).toBe("sk-shell")
      expect(env.ANTHROPIC_AUTH_TOKEN).toBe("tok-shell")
      // The SDK sets a few of its own (the entrypoint label, its version); the host session's value never survives.
      for (const [name, value] of Object.entries(hostSession)) expect(env[name], name).not.toBe(value)
      expect(env.CLAUDE_CODE_ENTRYPOINT).toBe("sdk-ts")
      // the marker that carries the option is not an environment variable of Claude
      expect(Object.keys(env).filter((name) => name.startsWith("MOLLY_"))).toEqual([])
      claude.check()
    }),
  )
})
