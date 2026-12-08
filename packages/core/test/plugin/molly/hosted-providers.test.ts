import { AI, Media, Message, TextPart } from "@opencode/ai/effect"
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
import { Effect, Layer, Schedule, Scope, Stream } from "effect"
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

const fixture = Effect.fn(function* (
  host: MollyHostedProviders.Host,
  // An id, or an id with the `capabilities.reasoning` flag `/models` reports for it.
  listed: readonly (string | MollyHostedProviders.Listed)[],
  // Hooks registered before the plugin, the way built-in shaping runs ahead of it.
  before?: (hooks: PluginHooks.Interface) => Effect.Effect<unknown, never, Scope.Scope>,
) {
  const providerID = Provider.ID.make(host.id)
  const integrationID = Integration.ID.make(host.id)
  const entries = listed.map((item) => (typeof item === "string" ? { id: item } : item))
  const requests: Request[] = []
  const replies: Response[] = []
  const http = HttpClient.make((request) =>
    Effect.gen(function* () {
      requests.push(yield* HttpClientRequest.toWeb(request).pipe(Effect.orDie))
      if (request.url.endsWith("/models"))
        return HttpClientResponse.fromWeb(
          request,
          Response.json({
            data: entries.map((item) =>
              item.reasoning === undefined
                ? { id: item.id }
                : { id: item.id, capabilities: { reasoning: item.reasoning } },
            ),
          }),
        )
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
  if (before) yield* before(hooks)
  const plugin = yield* Plugin.Service
  const pluginHost = yield* PluginHost.make(plugin, "test")
  yield* MollyHostedProviders.Plugin.effect(pluginHost).pipe(Effect.provideService(HttpClient.HttpClient, http))
  yield* integrations.connection.key({ integrationID, key: `${host.id}-test-key` })
  const session = yield* sessions.create({ location: Location.Ref.make({ directory: location.directory }) })
  // Waits until the account's `/models` list replaced the table.
  const listedModels = Effect.gen(function* () {
    const all = (yield* models.all()).filter((model) => model.providerID === providerID)
    const ids = all.map((model) => String(model.id)).toSorted()
    if (
      ids.join() !==
      entries
        .map((item) => item.id)
        .filter((id) => !host.skip?.(id))
        .toSorted()
        .join()
    )
      return yield* Effect.fail("pending")
    return all
  }).pipe(Effect.retry(polling))
  const send = (modelID: string, options: { variant?: string; messages?: Message[] } = {}) =>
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
        messages: options.messages ?? [Message.user("Hello")],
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
    expect(
      MollyHostedProviders.models(MollyHostedProviders.lutheos, undefined).map((model) => String(model.id)),
    ).toEqual(Object.keys(MollyHostedProviders.lutheos.models))
  })

  test("lays the table's metadata over /models ids and gives an unknown id cautious defaults", () => {
    const [kimi, unknown] = MollyHostedProviders.models(MollyHostedProviders.lutheos, [
      { id: "kimi-k3.1-pro-abliterated" },
      { id: "brand-new-model" },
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

  test("a Lutheos model /models marks as reasoning offers low, medium and high effort", () => {
    const [reasoning, plain, unmarked] = MollyHostedProviders.models(MollyHostedProviders.lutheos, [
      { id: "deepseek-v4.1-flash", reasoning: true },
      { id: "glm-5.3-abliterated", reasoning: false },
      { id: "kimi-k3.1-pro-abliterated" },
    ])
    expect(reasoning?.variants.map((variant) => [variant.id, variant.settings?.reasoningEffort])).toEqual([
      ["low", "low"],
      ["medium", "medium"],
      ["high", "high"],
    ])
    expect(plain?.variants).toEqual([])
    expect(unmarked?.variants).toEqual([])
  })

  test("SubQ Savant takes no temperature, reads images and offers low, high and max effort", () => {
    const [savant] = MollyHostedProviders.models(MollyHostedProviders.subq, [
      { id: "subq-savant-1.4" },
      { id: "subq-snap-1.3" },
    ])
    expect(
      MollyHostedProviders.models(MollyHostedProviders.subq, [{ id: "subq-savant-1.4" }, { id: "subq-snap-1.3" }]),
    ).toHaveLength(1)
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

  test("removes the temperature SubQ rejects and spots an image sent by link", () => {
    const options: Record<string, unknown> = { temperature: 0.3, maxTokens: 100 }
    MollyHostedProviders.subqOptions(options)
    expect(options).toEqual({ maxTokens: 100 })
    const image = (url: string) => Message.user([{ type: "media", media: Media.url(url, { mediaType: "image/png" }) }])
    expect(MollyHostedProviders.linksImage([image("https://example.test/cat.png")])).toBe(true)
    expect(MollyHostedProviders.linksImage([image("data:image/png;base64,AAAA")])).toBe(false)
    expect(MollyHostedProviders.linksImage([Message.user("Hello")])).toBe(false)
  })

  test("gives an unknown SubQ id cautious defaults", () => {
    const [unknown] = MollyHostedProviders.models(MollyHostedProviders.subq, [{ id: "subq-savant-2.0" }])
    expect(unknown).toMatchObject({
      name: "subq-savant-2.0",
      limit: { context: 128_000, output: 16_000 },
      cost: [],
      capabilities: { temperature: false, input: ["text"] },
      variants: [],
    })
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
          { id: "deepseek-v4.1-flash", reasoning: true },
          { id: "glm-5.3-abliterated", reasoning: false },
          "kimi-k3.1-pro-abliterated",
          "brand-new-model",
        ])
        const models = yield* test.listedModels
        expect(models.find((model) => model.id === "brand-new-model")).toMatchObject({ cost: [], variants: [] })
        // Effort comes from the reasoning flag `/models` reports, not from a list in the table.
        expect(
          models.find((model) => model.id === "deepseek-v4.1-flash")?.variants.map((variant) => String(variant.id)),
        ).toEqual(["low", "medium", "high"])
        expect(models.find((model) => model.id === "glm-5.3-abliterated")?.variants).toEqual([])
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
        expect(quota).toMatchObject({
          reason: { _tag: "QuotaExceeded", message: expect.stringContaining("Lutheos credits ran out") },
        })

        // A real 429 arrives compressed, with the length of the compressed body.
        const compressed = Bun.gzipSync(JSON.stringify({ error: { code: "api_key_concurrency_exceeded" } }))
        test.replies.push(
          new Response(compressed, {
            status: 429,
            headers: {
              "content-type": "application/json",
              "content-encoding": "gzip",
              "content-length": String(compressed.byteLength),
              "retry-after": "7",
            },
          }),
        )
        const seen: Headers[] = []
        yield* test.hooks.register(
          "session",
          "http.response",
          (event) =>
            Effect.sync(() => {
              seen.push(event.response.headers)
            }),
          { providerID: test.providerID },
        )
        const limited = yield* test.send("deepseek-v4.1-flash").pipe(Effect.flip)
        expect(limited).toMatchObject({
          reason: { _tag: "RateLimit", retryAfterMs: 7000, message: expect.stringContaining("Retrying in 7 s") },
        })
        // The replacement keeps Retry-After and nothing that described the original body.
        const [replaced] = seen
        expect(replaced?.get("retry-after")).toBe("7")
        expect(replaced?.get("content-encoding")).toBeNull()
        expect(replaced?.get("content-length")).toBeNull()
      }),
    ),
  )

  it.live("SubQ drops the temperature, sends the effort and shows the reasoning field", () =>
    withEnv(env, () =>
      Effect.gen(function* () {
        // Shaping that runs ahead of the plugin still asks for a temperature.
        const test = yield* fixture(MollyHostedProviders.subq, ["subq-savant-1.4", "subq-snap-1.3"], (hooks) =>
          hooks.register(
            "session",
            "context",
            (event) =>
              Effect.sync(() => {
                event.options.temperature = 0.7
              }),
            { providerID: Provider.ID.make(MollyHostedProviders.subq.id) },
          ),
        )
        yield* test.listedModels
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
        // Not in SubQ's documentation, so not sent.
        expect(body).not.toHaveProperty("stream_options")
      }),
    ),
  )

  it.live("SubQ refuses an image sent by link with a plain message and sends nothing", () =>
    withEnv(env, () =>
      Effect.gen(function* () {
        const test = yield* fixture(MollyHostedProviders.subq, ["subq-savant-1.4"])
        yield* test.listedModels
        const linked = Message.user([
          TextPart.make("What is in this picture?"),
          { type: "media", media: Media.url("https://example.test/cat.png", { mediaType: "image/png" }) },
        ])
        const failure = yield* test.send("subq-savant-1.4", { messages: [linked] }).pipe(Effect.flip)
        expect(failure).toMatchObject({
          reason: { message: expect.stringContaining("Attach the image file instead of pasting its URL") },
        })
        expect(test.chat()).toHaveLength(0)

        // The same image embedded as data goes through, and the refusal does not stick to the next request.
        test.replies.push(sse({ choices: [{ index: 0, delta: { content: "A cat." }, finish_reason: "stop" }] }))
        const embedded = Message.user([
          TextPart.make("What is in this picture?"),
          { type: "media", media: Media.base64("iVBORw0KGgo=", "image/png") },
        ])
        const events = yield* test.send("subq-savant-1.4", { messages: [embedded] })
        expect(events).toContainEqual(expect.objectContaining({ type: "text-delta", text: "A cat." }))
        const body = yield* Effect.promise(() => test.chat()[0]!.text())
        expect(body).toContain("data:image/png;base64,iVBORw0KGgo=")
      }),
    ),
  )

  it.live("SubQ serves an id the table does not know with the fallback and no temperature", () =>
    withEnv(env, () =>
      Effect.gen(function* () {
        const test = yield* fixture(MollyHostedProviders.subq, ["subq-savant-1.4", "subq-savant-2.0"])
        const models = yield* test.listedModels
        expect(models.find((model) => model.id === "subq-savant-2.0")).toMatchObject({
          limit: { context: 128_000, output: 16_000 },
          capabilities: { temperature: false, input: ["text"] },
          cost: [],
        })
        test.replies.push(sse({ choices: [{ index: 0, delta: { content: "Hi." }, finish_reason: "stop" }] }))
        const events = yield* test.send("subq-savant-2.0")
        expect(events).toContainEqual(expect.objectContaining({ type: "text-delta", text: "Hi." }))
        const body = yield* Effect.promise(() => test.chat()[0]!.json())
        expect(body).toMatchObject({ model: "subq-savant-2.0" })
        expect(body).not.toHaveProperty("temperature")
        expect(body).not.toHaveProperty("reasoning_effort")
      }),
    ),
  )
})
