import { AI, Message } from "@opencode/ai/effect"
import { RequestExecutor } from "@opencode/ai/route"
import { Agent } from "@opencode/core/agent"
import { Integration } from "@opencode/core/integration"
import { Location } from "@opencode/core/location"
import { Model } from "@opencode/core/model"
import { ModelResolver } from "@opencode/core/model-resolver"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { MollyHostedProviders } from "@opencode/core/plugin/molly/hosted-providers"
import { Provider } from "@opencode/core/provider"
import { Session } from "@opencode/core/session"
import { SessionModelRequest } from "@opencode/core/session/model-request"
import { SessionModelTransport } from "@opencode/core/session/model-transport"
import { describe, expect, test } from "bun:test"
import { Effect, Layer, Schedule, Stream } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { Socket } from "effect/socket"
import { withEnv } from "../../fixture/env"
import { testEffect } from "../../lib/effect"
import { PluginTestLayer } from "../fixture"

const it = testEffect(
  Layer.merge(PluginTestLayer, SessionModelTransport.layer.pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal))),
)
const env = { LUTHEOS_API_KEY: undefined, SUBQ_API_KEY: undefined }
const polling = { times: 200, schedule: Schedule.spaced("1 millis") }
const sse = (...chunks: unknown[]) =>
  new Response([...chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`), "data: [DONE]\n\n"].join(""), {
    headers: { "content-type": "text/event-stream" },
  })

const fixture = Effect.fn(function* (host: MollyHostedProviders.Host, listed: readonly string[]) {
  const providerID = Provider.ID.make(host.id)
  const integrationID = Integration.ID.make(host.id)
  const requests: Request[] = []
  const replies: Response[] = []
  const http = HttpClient.make((request) =>
    Effect.gen(function* () {
      requests.push(yield* HttpClientRequest.toWeb(request).pipe(Effect.orDie))
      if (request.url.endsWith("/models"))
        return HttpClientResponse.fromWeb(request, Response.json({ data: listed.map((id) => ({ id })) }))
      const response = replies.shift()
      if (!response) throw new Error(`Unexpected request: ${request.url}`)
      return HttpClientResponse.fromWeb(request, response)
    }),
  )
  const models = yield* Model.Service
  const integrations = yield* Integration.Service
  const sessions = yield* Session.Service
  const location = yield* Location.Service
  const hooks = yield* PluginHooks.Service
  const plugin = yield* Plugin.Service
  const pluginHost = yield* PluginHost.make(plugin, "test")
  yield* MollyHostedProviders.Plugin.effect(pluginHost).pipe(Effect.provideService(HttpClient.HttpClient, http))
  yield* integrations.connection.key({ integrationID, key: `${host.id}-test-key` })
  const session = yield* sessions.create({ location: Location.Ref.make({ directory: location.directory }) })
  // Waits until the account's `/models` list replaced the table.
  const listedModels = Effect.gen(function* () {
    const all = (yield* models.all()).filter((model) => model.providerID === providerID)
    const ids = all.map((model) => String(model.id)).toSorted()
    if (ids.join() !== listed.filter((id) => !host.skip?.(id)).toSorted().join()) return yield* Effect.fail("pending")
    return all
  }).pipe(Effect.retry(polling))
  const send = (modelID: string, options: { variant?: string; prompt?: Message.Message[] } = {}) =>
    Effect.gen(function* () {
      const model = yield* models.get(providerID, Model.ID.make(modelID))
      if (!model) throw new Error(`No model ${modelID}`)
      const resolver = yield* ModelResolver.Service
      const resolved = yield* resolver.resolveModel(
        model,
        options.variant === undefined ? undefined : Model.VariantID.make(options.variant),
      )
      const service = yield* SessionModelRequest.Service
      const prepared = yield* service.primary({
        session,
        agent: Agent.ID.make("build"),
        model: resolved,
        system: [],
        messages: options.prompt ?? [Message.user("Hello")],
      })
      return yield* AI.stream(prepared.request, prepared.options).pipe(
        Stream.runCollect,
        Effect.provide(AI.layer.pipe(Layer.provide(RequestExecutor.layer), Layer.fresh)),
        Effect.provideService(HttpClient.HttpClient, http),
      )
    }).pipe(Effect.provide(SessionModelRequest.layer), Effect.provide(ModelResolver.layer))
  const chat = () => requests.filter((request) => request.url.endsWith("/chat/completions"))
  return { requests, replies, hooks, listedModels, send, chat, providerID }
})

describe("MollyHostedProviders catalog", () => {
  test("lists the table while no /models list is loaded", () => {
    expect(MollyHostedProviders.models(MollyHostedProviders.lutheos, undefined).map((model) => String(model.id))).toEqual(
      Object.keys(MollyHostedProviders.lutheos.models),
    )
  })

  test("lays the table's metadata over /models ids and gives an unknown id cautious defaults", () => {
    const [kimi, unknown] = MollyHostedProviders.models(MollyHostedProviders.lutheos, [
      "kimi-k3.1-pro-abliterated",
      "brand-new-model",
    ])
    expect(kimi).toMatchObject({
      name: "Kimi K3.1 Pro (abliterated)",
      package: "@opencode/ai/providers/openai-compatible",
      limit: { context: 1_000_000, output: 128_000 },
      cost: [{ input: 1.75, output: 3.5, cache: { read: 0.175 } }],
      capabilities: { tools: true, input: ["text"] },
    })
    expect(unknown).toMatchObject({
      name: "brand-new-model",
      limit: { context: 128_000, output: 16_000 },
      cost: [],
      capabilities: { tools: true, input: ["text"] },
    })
  })

  test("SubQ Savant takes no temperature, reads images and offers low, high and max effort", () => {
    const [savant] = MollyHostedProviders.models(MollyHostedProviders.subq, ["subq-savant-1.4", "subq-snap-1.3"])
    expect(MollyHostedProviders.models(MollyHostedProviders.subq, ["subq-savant-1.4", "subq-snap-1.3"])).toHaveLength(1)
    expect(savant).toMatchObject({
      limit: { context: 4_000_000 },
      cost: [{ input: 0.1, output: 0.5, cache: { read: 0.01 } }],
      capabilities: { temperature: false, input: ["text", "image"] },
    })
    expect(savant?.variants.map((variant) => [variant.id, variant.settings?.reasoningEffort])).toEqual([
      ["low", "low"],
      ["high", "high"],
      ["max", "max"],
    ])
  })

  test("strips the parameters SubQ rejects and refuses an image by URL", () => {
    const sent = MollyHostedProviders.subqRequest({
      model: "subq-savant-1.4",
      messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAA" } }] }],
      temperature: 0.3,
      logprobs: true,
      top_logprobs: 2,
      logit_bias: { 1: 1 },
      functions: [],
      function_call: "auto",
      web_search_options: {},
      audio: {},
      reasoning_effort: "max",
    })
    expect(sent).toEqual({
      type: "send",
      body: {
        model: "subq-savant-1.4",
        messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAA" } }] }],
        reasoning_effort: "max",
      },
    })
    const rejected = MollyHostedProviders.subqRequest({
      messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "https://example.test/cat.png" } }] }],
    })
    expect(rejected).toMatchObject({ type: "reject", message: expect.stringContaining("Attach the image file") })
  })

  test("turns Lutheos 402 and 429 into plain text", () => {
    expect(
      MollyHostedProviders.lutheosError(402, JSON.stringify({ error: { code: "insufficient_credit" } }), null),
    ).toMatchObject({ status: 402, message: expect.stringContaining("credits ran out") })
    expect(
      MollyHostedProviders.lutheosError(429, JSON.stringify({ error: { code: "api_key_rpm_exceeded" } }), "12"),
    ).toEqual({
      status: 429,
      message: "Lutheos rate limit: this key sent too many requests this minute. Retrying in 12 s.",
      retryAfter: 12,
    })
    expect(
      MollyHostedProviders.lutheosError(429, JSON.stringify({ error: "api_key_concurrency_exceeded" }), null),
    ).toMatchObject({ message: expect.stringContaining("too many requests are running at once"), retryAfter: 5 })
    expect(MollyHostedProviders.lutheosError(500, "{}", null)).toBeUndefined()
  })
})

describe("MollyHostedProviders with a fake account", () => {
  it.live("Lutheos lists the account's models and asks for usage in the stream", () =>
    withEnv(env, () =>
      Effect.gen(function* () {
        const test = yield* fixture(MollyHostedProviders.lutheos, [
          "deepseek-v4.1-flash",
          "kimi-k3.1-pro-abliterated",
          "brand-new-model",
        ])
        const models = yield* test.listedModels
        expect(models.find((model) => model.id === "brand-new-model")).toMatchObject({ cost: [] })
        const list = test.requests.find((request) => request.url.endsWith("/models"))
        expect(list?.url).toBe("https://lutheos.com/v1/models")
        expect(list?.headers.get("authorization")).toBe("Bearer lutheos-test-key")

        test.replies.push(
          sse(
            { choices: [{ index: 0, delta: { role: "assistant", content: "Hi" }, finish_reason: "stop" }] },
            { choices: [], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } },
          ),
        )
        const events = yield* test.send("deepseek-v4.1-flash")
        expect(events).toContainEqual(expect.objectContaining({ type: "text-delta", text: "Hi" }))
        const [request] = test.chat()
        expect(request?.url).toBe("https://lutheos.com/v1/chat/completions")
        expect(request?.headers.get("authorization")).toBe("Bearer lutheos-test-key")
        expect(yield* Effect.promise(() => request!.json())).toMatchObject({
          model: "deepseek-v4.1-flash",
          stream: true,
          stream_options: { include_usage: true },
        })
      }),
    ),
  )

  it.live("Lutheos says the credits ran out on a 402 and keeps Retry-After on a 429", () =>
    withEnv(env, () =>
      Effect.gen(function* () {
        const test = yield* fixture(MollyHostedProviders.lutheos, ["deepseek-v4.1-flash"])
        yield* test.listedModels
        test.replies.push(
          Response.json({ error: { code: "insufficient_credit", message: "insufficient credit" } }, { status: 402 }),
        )
        const quota = yield* test.send("deepseek-v4.1-flash").pipe(Effect.flip)
        expect(quota.reason).toMatchObject({
          _tag: "QuotaExceeded",
          message: expect.stringContaining("Lutheos credits ran out"),
        })

        test.replies.push(
          Response.json(
            { error: { code: "api_key_concurrency_exceeded" } },
            { status: 429, headers: { "retry-after": "7" } },
          ),
        )
        const limited = yield* test.send("deepseek-v4.1-flash").pipe(Effect.flip)
        expect(limited.reason).toMatchObject({
          _tag: "RateLimit",
          retryAfterMs: 7000,
          message: expect.stringContaining("Retrying in 7 s"),
        })
      }),
    ),
  )

  it.live("SubQ drops the temperature, sends the effort and shows the reasoning field", () =>
    withEnv(env, () =>
      Effect.gen(function* () {
        const test = yield* fixture(MollyHostedProviders.subq, ["subq-savant-1.4", "subq-snap-1.3"])
        yield* test.listedModels
        // Something upstream of the request still asks for a temperature.
        yield* test.hooks.register(
          "session",
          "context",
          (event) =>
            Effect.sync(() => {
              event.options.temperature = 0.7
            }),
          { providerID: test.providerID },
        )
        test.replies.push(
          sse(
            { choices: [{ index: 0, delta: { role: "assistant", reasoning: "Thinking it over." } }] },
            { choices: [{ index: 0, delta: { content: "Done." }, finish_reason: "stop" }] },
            {
              choices: [],
              usage: {
                prompt_tokens: 3,
                completion_tokens: 9,
                total_tokens: 12,
                completion_tokens_details: { reasoning_tokens: 7 },
              },
            },
          ),
        )
        const events = yield* test.send("subq-savant-1.4", { variant: "max" })
        expect(events).toContainEqual(expect.objectContaining({ type: "reasoning-delta", text: "Thinking it over." }))
        expect(events).toContainEqual(expect.objectContaining({ type: "text-delta", text: "Done." }))
        const [request] = test.chat()
        expect(request?.url).toBe("https://api.subq.ai/v1/chat/completions")
        const body = yield* Effect.promise(() => request!.json())
        expect(body).toMatchObject({ model: "subq-savant-1.4", reasoning_effort: "max" })
        expect(body).not.toHaveProperty("temperature")
      }),
    ),
  )
})
