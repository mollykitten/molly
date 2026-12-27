import { expect, test } from "bun:test"
import { Effect } from "effect"
import { Headers, HttpClient, HttpClientResponse } from "effect/http"
import { httpClient } from "@opencode/util/effect/app-node-platform"
import { ai } from "@opencode/ai/effect"
import { ModelResolver } from "@opencode/core/model-resolver"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { PluginTestLayer } from "../fixture"
import { Credential } from "@opencode/core/credential"
import { Integration } from "@opencode/core/integration"
import { ChatGPTProfiles } from "@opencode/core/plugin/provider/chatgpt-profiles"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { testEffect } from "../../lib/effect"
import { Agent } from "@opencode/core/agent"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Location } from "@opencode/core/location"
import { Project } from "@opencode/core/project"
import { Session } from "@opencode/core/session"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { Money } from "@opencode/schema/money"
import { DateTime, FileSystem, Layer } from "effect"
import { withEnv } from "../../fixture/env"
import { location } from "../../fixture/location"
import { AbsolutePath } from "@opencode/core/schema"
import { NodeFileSystem } from "@effect/platform-node"

const it = testEffect(LayerNode.compile(Credential.node))
const runtime = testEffect(PluginTestLayer)
const integrationID = Integration.ID.make("openai")
const ref = location({ directory: AbsolutePath.make("test") })
const sessions = testEffect(Layer.merge(NodeFileSystem.layer, AppNodeBuilder.build(
  LayerNode.group([SessionRunnerModel.node, Credential.node]),
  [Location.node.replace(Layer.succeed(Location.Service, Location.Service.of(ref))),
    httpClient.replace(Layer.succeed(HttpClient.HttpClient, HttpClient.make((request) =>
      Effect.succeed(HttpClientResponse.fromWeb(request, Response.json({ models: [
        {slug: "different-model", visibility: "list", supported_in_api: true},
      ] }))),
    )))],
)))
const oauth = (access: string) =>
  Credential.OAuth.make({
    type: "oauth",
    methodID: Integration.MethodID.make("chatgpt-browser"),
    access,
    refresh: "refresh",
    expires: Number.MAX_SAFE_INTEGER,
    metadata: { accountID: access },
  })

sessions.effect("session honors the saved scout profile and advances once without changing the active account", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const home = yield* fs.makeTempDirectoryScoped()
    const credentials = yield* Credential.Service
    const runner = yield* SessionRunnerModel.Service
    const a = yield* credentials.create({ integrationID, value: oauth("A") })
    const b = yield* credentials.create({ integrationID, value: oauth("B") })
    const model = Model.Info.make({
      providerID: Provider.ID.openai, id: Model.ID.make("gpt-6-sol"), name: "test",
      modelID: Model.ID.make("gpt-6-sol"), package: "@opencode/ai/providers/openai/responses",
      capabilities: { tools: true, input: ["text"], output: ["text"] },
      variants: [], time: { released: 0 }, cost: [], status: "active", enabled: true,
      limit: { context: 100, output: 20 },
    })
    const session = Session.Info.make({
      id: Session.ID.make("ses_profiles"), projectID: Project.ID.global, title: "test",
      model: { id: model.id, providerID: model.providerID }, cost: Money.USD.zero,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) }, location: ref,
    })
    yield* withEnv({ MOLLY_HOME: home }, () => Effect.gen(function* () {
      yield* fs.makeDirectory(`${home}/routing`)
      yield* fs.writeFileString(ChatGPTProfiles.file(), JSON.stringify({ scout: a.id }))
      const current = yield* runner.resolve(session, () => Effect.succeed([model]), { agent: Agent.ID.make("scout"), kind: "primary" })
      expect(Headers.fromInput(current.model.options?.http?.headers)["chatgpt-account-id"]).toBe("A")
      const next = yield* current.chatgpt!.next
      expect(Headers.fromInput(next!.model.options?.http?.headers)["chatgpt-account-id"]).toBe("B")
      expect(yield* next!.chatgpt!.next).toBeUndefined()
      expect((yield* credentials.list(integrationID)).at(-1)?.id).toBe(b.id)
      const other = yield* credentials.create({ integrationID, value: Credential.OAuth.make({
        ...oauth("C"), methodID: Integration.MethodID.make("chatgpt-token-sharing"),
      }) })
      yield* fs.writeFileString(ChatGPTProfiles.file(), JSON.stringify({ scout: other.id }))
      const eligible = yield* runner.resolve(session, () => Effect.succeed([model]), { agent: Agent.ID.make("scout"), kind: "primary" })
      expect(eligible.chatgpt?.sharing).toBe(false)
    }))
  }),
)

it.effect("concurrent role queues resolve independently, exclude keys and exhaust once", () =>
  Effect.gen(function* () {
    const credentials = yield* Credential.Service
    const a = yield* credentials.create({ integrationID, value: oauth("A") })
    yield* credentials.create({ integrationID, value: Credential.Key.make({ type: "key", key: "key" }) })
    const b = yield* credentials.create({ integrationID, value: oauth("B") })
    const rows = yield* credentials.list(integrationID)
    const run = (id: string) =>
      Effect.gen(function* () {
        const next = ChatGPTProfiles.queue(rows, id, (entry) =>
          credentials.get(entry.id).pipe(Effect.map((row) => row?.value)),
        )
        return [(yield* next)?.access, (yield* next)?.access, yield* next]
      })
    expect(yield* Effect.all([run(a.id), run(b.id)], { concurrency: 2 })).toEqual([
      ["A", "B", undefined],
      ["B", "A", undefined],
    ])
    expect(yield* credentials.list(integrationID)).toEqual(rows)
  }),
)

it.effect("removal during refresh discards a stale result and advances to the remaining profile", () =>
  Effect.gen(function* () {
    const credentials = yield* Credential.Service
    const a = yield* credentials.create({ integrationID, value: oauth("A") })
    yield* credentials.create({ integrationID, value: oauth("B") })
    const next = ChatGPTProfiles.queue(yield* credentials.list(integrationID), a.id, (entry) =>
      credentials.refresh(entry.id, {
        stale: () => entry.id === a.id,
        refresh: () => credentials.remove(a.id).pipe(Effect.as(oauth("stale"))),
      }),
    )
    expect((yield* next)?.access).toBe("B")
    expect(yield* credentials.get(a.id)).toBeUndefined()
    expect(yield* next).toBeUndefined()
  }),
)

runtime.effect("concurrent role requests pair each bearer with its own account despite the active catalog overlay", () =>
  Effect.gen(function* () {
    const credentials = yield* Credential.Service
    const resolver = yield* ModelResolver.Service
    const a = yield* credentials.create({ integrationID, value: oauth("A") })
    const b = yield* credentials.create({ integrationID, value: oauth("B") })
    const model = Model.Info.make({
      providerID: Provider.ID.openai, id: Model.ID.make("gpt-6-sol"), name: "test",
      modelID: Model.ID.make("gpt-6-sol"),
      package: "@opencode/ai/providers/openai/responses",
      headers: { "ChatGPT-Account-Id": "B" },
      capabilities: { tools: true, input: ["text"], output: ["text"] },
      variants: [], time: { released: 0 }, cost: [], status: "active", enabled: true,
      limit: { context: 100, output: 20 },
    })
    const run = Effect.fn(function* (preferred: string) {
      const current = yield* resolver.resolveModel(model, undefined, { preferred, credentials })
      const headers = yield* current.model.route.auth.apply({
        request: ai.request({ model: current.model, prompt: "Hello" }),
        method: "POST",
        url: current.model.route.endpoint.baseURL ?? "",
        body: "{}",
        headers: Headers.fromInput(current.model.options?.http?.headers),
      })
      return [headers.authorization, headers["chatgpt-account-id"]]
    })
    expect(yield* Effect.all([run(a.id), run(b.id)], { concurrency: 2 })).toEqual([["Bearer A", "A"], ["Bearer B", "B"]])
    expect((yield* credentials.list(integrationID)).at(-1)?.id).toBe(b.id)
  }).pipe(Effect.provide(ModelResolver.layer)),
)

test("quota and expired authorization switch only before output and never on cancellation", () => {
  for (const type of ["provider.quota", "provider.chatgpt-limit", "provider.chatgpt-workspace-limit", "provider.auth"]) {
    expect(ChatGPTProfiles.decision(type, false, false)).toBe("next")
    expect(ChatGPTProfiles.decision(type, true, false)).toBe("stop")
    expect(ChatGPTProfiles.decision(type, false, true)).toBe("stop")
  }
  expect(ChatGPTProfiles.decision("provider.timeout", false, false)).toBe("default")
})

test("role preferences persist only connected IDs and clear independently", () => {
  const profiles = [{ id: "cred_a", label: "Personal" }, { id: "cred_b", label: "Work" }]
  const first = ChatGPTProfiles.edit("", "molly", "cred_a", profiles)
  const both = ChatGPTProfiles.edit(first, "advisor", "cred_b", profiles)
  expect(JSON.parse(both)).toEqual({ molly: "cred_a", advisor: "cred_b" })
  expect(JSON.parse(ChatGPTProfiles.edit(both, "advisor", null, profiles))).toEqual({ molly: "cred_a" })
  expect(() => ChatGPTProfiles.edit(first, "scout", "missing", profiles)).toThrow()
  expect(() => ChatGPTProfiles.edit(first, "unknown", "cred_a", profiles)).toThrow()
})
