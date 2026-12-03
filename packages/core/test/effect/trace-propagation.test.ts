import { describe, expect } from "bun:test"
import { RequestExecutor } from "@opencode/ai/route"
import { Effect } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { requestExecutor } from "@opencode/core/effect/app-node-platform"
import { LayerNodePlatform } from "@opencode/util/effect/app-node-platform"
import { withEnv } from "../fixture/env"
import { it } from "../lib/effect"

// molly: Effect's HTTP client puts `traceparent` and `b3` on every request made inside a span. A provider, a model
// catalog or any other third-party host is not meant to receive opaque trace ids, so under Molly they stay off. These
// tests build the real nodes (`requestExecutor` with its timeout and client-certificate layers, and the shared
// `httpClient`) and read the headers at the fetch, which is where a host would see them.

const molly = { OPENCODE_BRAND: "molly" }
const upstream = { OPENCODE_BRAND: undefined }

/** A fetch that records the headers of what would go on the wire. */
const recording = () => {
  const seen: Array<Headers> = []
  const fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) => {
      seen.push(new Headers(input instanceof Request ? input.headers : init?.headers))

      return Promise.resolve(new Response("{}", { status: 200 }))
    },
    { preconnect: globalThis.fetch.preconnect },
  )

  return { seen, fetch }
}

const names = (headers: Headers | undefined) => [...(headers?.keys() ?? [])]

const viaExecutor = Effect.gen(function* () {
  const wire = recording()

  yield* Effect.gen(function* () {
    const executor = yield* RequestExecutor.Service

    yield* executor
      .execute(
        HttpClientRequest.post("https://provider.test/v1/chat").pipe(
          HttpClientRequest.setHeader("User-Agent", "molly/1.2.3"),
          HttpClientRequest.bodyJsonUnsafe({ model: "x" }),
        ),
      )
      .pipe(Effect.withSpan("turn"))
  }).pipe(
    Effect.provide(AppNodeBuilder.build(requestExecutor)),
    Effect.provideService(FetchHttpClient.Fetch, wire.fetch),
  )

  return wire.seen[0]
})

const viaSharedClient = Effect.gen(function* () {
  const wire = recording()

  yield* HttpClient.get("https://catalog.test/api.json").pipe(
    Effect.flatMap((response) => response.text),
    Effect.withSpan("refresh"),
    Effect.provide(AppNodeBuilder.build(LayerNodePlatform.httpClient)),
    Effect.provideService(FetchHttpClient.Fetch, wire.fetch),
  )

  return wire.seen[0]
})

describe("trace headers on outgoing requests", () => {
  it.live("model requests under Molly carry the User-Agent and no trace headers", () =>
    withEnv(molly, () =>
      Effect.gen(function* () {
        const headers = yield* viaExecutor

        expect(headers?.get("user-agent")).toBe("molly/1.2.3")
        expect(names(headers)).not.toContain("traceparent")
        expect(names(headers)).not.toContain("b3")
      }),
    ),
  )

  it.live("requests of the shared http client under Molly carry no trace headers", () =>
    withEnv(molly, () =>
      Effect.gen(function* () {
        const headers = yield* viaSharedClient

        expect(headers).toBeDefined()
        expect(names(headers)).not.toContain("traceparent")
        expect(names(headers)).not.toContain("b3")
      }),
    ),
  )

  // Without Molly's brand the same requests carry them, so the two tests above would catch a regression.
  it.live("upstream keeps them, on both paths", () =>
    withEnv(upstream, () =>
      Effect.gen(function* () {
        for (const headers of [yield* viaExecutor, yield* viaSharedClient]) {
          expect(names(headers)).toContain("traceparent")
          expect(names(headers)).toContain("b3")
        }
      }),
    ),
  )
})
