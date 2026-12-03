import { describe, expect } from "bun:test"
import { RequestExecutor } from "@opencode/ai/route"
import { Effect, Layer } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { withoutTracePropagation } from "@opencode/core/effect/app-node-platform"
import { MollyBrand } from "@opencode/core/plugin/molly/brand"
import { withEnv } from "../fixture/env"
import { testEffect } from "../lib/effect"

// molly: Effect's HTTP client puts `traceparent` and `b3` on every request made inside a span. The privacy defaults
// promise a provider sees `User-Agent` and nothing identifying, so under Molly these must not reach it.

const seen: Array<Record<string, string>> = []

// Stands in for the network: `HttpClient.make` is where tracing adds its headers, so what its handler receives is
// what a provider would receive.
const network = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.sync(() => {
      seen.push({ ...request.headers })
      return HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 }))
    }),
  ),
)

const clientLayer = withoutTracePropagation.pipe(Layer.provide(network))
const executorLayer = RequestExecutor.layer.pipe(Layer.provide(clientLayer))

const send = Effect.gen(function* () {
  seen.length = 0
  const request = HttpClientRequest.get("https://provider.test/v1/chat").pipe(
    HttpClientRequest.setHeader("User-Agent", "molly/1.2.3"),
  )
  yield* Effect.flatMap(HttpClient.HttpClient, (client) => client.execute(request)).pipe(Effect.withSpan("turn"))
  return seen[0]
})

const it = testEffect(Layer.merge(clientLayer, executorLayer))

const trace = ["traceparent", "b3"]

describe("provider request trace headers", () => {
  it.effect("are off under Molly and the User-Agent stays", () =>
    withEnv({ OPENCODE_BRAND: "molly" }, () =>
      Effect.gen(function* () {
        expect(MollyBrand.active()).toBe(true)
        const headers = yield* send
        expect(headers["user-agent"]).toBe("molly/1.2.3")
        trace.forEach((name) => expect(Object.keys(headers)).not.toContain(name))
      }),
    ),
  )

  it.effect("are off for requests made through the model request executor", () =>
    withEnv({ OPENCODE_BRAND: "molly" }, () =>
      Effect.gen(function* () {
        seen.length = 0
        const executor = yield* RequestExecutor.Service
        yield* executor
          .execute(
            HttpClientRequest.post("https://provider.test/v1/chat").pipe(
              HttpClientRequest.setHeader("User-Agent", "molly/1.2.3"),
              HttpClientRequest.bodyJsonUnsafe({ model: "x" }),
            ),
          )
          .pipe(Effect.withSpan("turn"))
        expect(seen).toHaveLength(1)
        expect(seen[0]["user-agent"]).toBe("molly/1.2.3")
        trace.forEach((name) => expect(Object.keys(seen[0])).not.toContain(name))
      }),
    ),
  )

  it.effect("stay for upstream, so the control proves the test would catch them", () =>
    withEnv({ OPENCODE_BRAND: undefined }, () =>
      Effect.gen(function* () {
        expect(MollyBrand.active()).toBe(false)
        const headers = yield* send
        expect(Object.keys(headers)).toContain("traceparent")
        expect(Object.keys(headers)).toContain("b3")
      }),
    ),
  )
})
