export * as MollyHostedProviders from "./hosted-providers.js"

import type { Message } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import type { SessionRequest } from "@opencode/plugin/effect/session"
import { Money } from "@opencode/schema/money"
import { Effect, Option, Schema, Stream } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { App } from "../../app.js"
import { Config } from "../../config.js"
import { Integration } from "../../integration.js"
import { IntegrationConnection } from "../../integration/connection.js"
import { Model } from "../../model.js"
import { Provider } from "../../provider.js"
import { SharedCache } from "../../shared-cache.js"
import { Variant } from "../../variant.js"
import type { PluginInternal } from "../internal.js"
import { foldSettings } from "../provider/configured.js"
import { activeCredential } from "../provider/credential-settings.js"
import { ProviderRefresh } from "../provider/refresh.js"

// Hosted OpenAI-compatible providers molly ships with: Lutheos and Subquadratic (SubQ). Each one is an integration with
// an API key (or an environment variable) and a provider on the generic OpenAI-compatible package. The model list is
// the account's own `GET /models`, cached and refreshed like OpenRouter's, with the metadata below laid over the ids it
// knows. An id the table does not know stays usable with cautious defaults.

const packageName = "@opencode/ai/providers/openai-compatible"

/** What the table knows about one model. Prices are USD per million tokens. */
export interface Known {
  readonly name: string
  readonly context: number
  readonly output: number
  readonly price?: { readonly input: number; readonly output: number; readonly cacheRead?: number }
  readonly input?: readonly string[]
  readonly tools?: boolean
  /** False when the endpoint fixes the sampling temperature. */
  readonly temperature?: boolean
  /** `reasoning_effort` values the model takes, offered as variants. */
  readonly efforts?: readonly string[]
  readonly status?: Model.Info["status"]
}

export interface Host {
  readonly id: string
  readonly name: string
  readonly baseURL: string
  readonly env: readonly string[]
  readonly models: Readonly<Record<string, Known>>
  /** Defaults for an id from `/models` that the table does not know. */
  readonly fallback: Omit<Known, "name">
  /** Ids `/models` lists that are not chat models. */
  readonly skip?: (id: string) => boolean
  readonly compatibility?: Model.Info["compatibility"]
}

// Lutheos: https://lutheos.com/v1. Tool calling and reasoning are not documented; tools stay on so the agent works, and
// the input is text only until images are confirmed.
export const lutheos: Host = {
  id: "lutheos",
  name: "Lutheos",
  baseURL: "https://lutheos.com/v1",
  env: ["LUTHEOS_API_KEY"],
  fallback: { context: 128_000, output: 16_000 },
  models: {
    "kimi-k3.1-pro-abliterated": {
      name: "Kimi K3.1 Pro (abliterated)",
      context: 1_000_000,
      output: 128_000,
      price: { input: 1.75, output: 3.5, cacheRead: 0.175 },
    },
    "glm-5.3-abliterated": {
      name: "GLM 5.3 (abliterated)",
      context: 1_000_000,
      output: 128_000,
      price: { input: 0.9, output: 1.8 },
    },
    "glm-5.3-flash-abliterated": {
      name: "GLM 5.3 Flash (abliterated)",
      context: 1_000_000,
      output: 128_000,
      price: { input: 0.1, output: 0.45 },
      // Lutheos lists it as under maintenance.
      status: "beta",
    },
    "deepseek-v4.1-flash-abliterated": {
      name: "DeepSeek V4.1 Flash (abliterated)",
      context: 1_000_000,
      output: 128_000,
      price: { input: 0.1, output: 0.4 },
    },
    "deepseek-v4.1-flash": {
      name: "DeepSeek V4.1 Flash",
      context: 1_000_000,
      output: 128_000,
      price: { input: 0.08, output: 0.32 },
    },
    "glm-5.3-flash": {
      name: "GLM 5.3 Flash",
      context: 1_000_000,
      output: 128_000,
      price: { input: 0.08, output: 0.42 },
    },
    "qwen4-35b-abliterated": {
      name: "Qwen4 35B (abliterated)",
      context: 1_000_000,
      output: 128_000,
      price: { input: 0.045, output: 0.15 },
    },
  },
}

// SubQ: https://api.subq.ai/v1. Reasoning is always on and `reasoning_effort` picks low, high (the default) or max; the
// temperature is fixed at 1. The output limit is not published, so it stays at a cautious 128K.
export const subq: Host = {
  id: "subq",
  name: "Subquadratic",
  baseURL: "https://api.subq.ai/v1",
  env: ["SUBQ_API_KEY"],
  fallback: { context: 128_000, output: 16_000, temperature: false },
  // `stream_options.include_usage` is not in SubQ's documentation, so it is not sent; usage is read from the last
  // chunk when SubQ sends it there anyway.
  compatibility: { streamUsage: false },
  // `subq-snap-*` answers on the System One decision endpoint, not on chat completions.
  skip: (id) => id.startsWith("subq-snap"),
  models: {
    "subq-savant-1.4": {
      name: "SubQ Savant 1.4",
      context: 4_000_000,
      output: 128_000,
      price: { input: 0.1, output: 0.5, cacheRead: 0.01 },
      input: ["text", "image"],
      temperature: false,
      efforts: ["low", "high", "max"],
    },
  },
}

export const hosts: readonly Host[] = [lutheos, subq]

/** One entry of `/models`: the id, and whether the host says the model reasons. */
export interface Listed {
  readonly id: string
  readonly reasoning?: boolean
}

/**
 * Builds one catalog model from the table, or from the host's fallback for an id it does not know. Efforts in the table
 * win; otherwise a model `/models` marks as reasoning gets the protocol's default efforts.
 */
export function model(host: Host, id: string, reasoning?: boolean): Model.Info {
  const providerID = Provider.ID.make(host.id)
  const known = host.models[id]
  const meta: Known = known ?? { ...host.fallback, name: id }
  const base: Model.Info = {
    ...Model.Info.default(providerID, Model.ID.make(id)),
    name: meta.name,
    package: packageName,
    compatibility: host.compatibility,
    capabilities: {
      tools: meta.tools ?? true,
      input: [...(meta.input ?? ["text"])],
      output: ["text"],
      ...(meta.temperature === false ? { temperature: false } : {}),
    },
    cost: meta.price
      ? [
          {
            input: Money.USDPerMillionTokens.make(meta.price.input),
            output: Money.USDPerMillionTokens.make(meta.price.output),
            cache: {
              read: Money.USDPerMillionTokens.make(meta.price.cacheRead ?? meta.price.input),
              write: Money.USDPerMillionTokens.make(meta.price.input),
            },
          },
        ]
      : [],
    status: meta.status ?? "active",
    limit: { context: meta.context, output: meta.output },
  }
  if (meta.efforts) return { ...base, variants: Variant.resolve(base, [{ type: "effort", values: meta.efforts }]) }
  if (reasoning) return { ...base, variants: Variant.resolve(base) }
  return base
}

/**
 * The host's models: every id `/models` returned (the table's metadata where it knows the id), or the whole table
 * while no list is loaded yet.
 */
export function models(host: Host, discovered: readonly Listed[] | undefined): Model.Info[] {
  const listed = discovered ?? Object.keys(host.models).map((id): Listed => ({ id }))
  return listed.filter((item) => !host.skip?.(item.id)).map((item) => model(host, item.id, item.reasoning))
}

// SubQ fixes the temperature at 1. The chat body the protocol builds carries no other field SubQ is known to reject.
const subqUnsupported = ["temperature"] as const

const subqMessage =
  "SubQ reads images only as embedded data, not by link. Attach the image file instead of pasting its URL."

/** True when a message sends an image by link: SubQ reads images only as data URIs. */
export function linksImage(messages: ReadonlyArray<Message>): boolean {
  return messages.some(
    (message) =>
      message.role === "user" &&
      message.content.some((part) => {
        if (part.type !== "media" || part.media.kind !== "image" || part.media.source.type !== "url") return false
        return !part.media.source.url.startsWith("data:")
      }),
  )
}

function subqImages(id: string) {
  return (subq.models[id]?.input ?? subq.fallback.input ?? ["text"]).includes("image")
}

/** Removes the generation settings SubQ rejects from a request's options, before the body is built. */
export function subqOptions(options: Record<string, unknown>) {
  for (const key of subqUnsupported) delete options[key]
}

const ErrorBody = Schema.Struct({
  error: Schema.optional(
    Schema.Union([
      Schema.String,
      Schema.Struct({
        code: Schema.optional(Schema.Union([Schema.String, Schema.Number])),
        type: Schema.optional(Schema.String),
        message: Schema.optional(Schema.String),
      }),
    ]),
  ),
  code: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
})
const decodeErrorBody = Schema.decodeUnknownOption(Schema.fromJsonString(ErrorBody))

export interface LutheosError {
  readonly status: 402 | 429
  readonly message: string
  /** Seconds to wait before a retry, for a 429. */
  readonly retryAfter?: number
}

/**
 * Lutheos answers 402 `insufficient_credit` when the balance is empty, and 429 `api_key_rpm_exceeded` or
 * `api_key_concurrency_exceeded` with Retry-After when the key is over its limits. This turns them into plain text.
 */
export function lutheosError(status: number, text: string, retryAfterHeader: string | null): LutheosError | undefined {
  const body = Option.getOrUndefined(decodeErrorBody(text))
  const error = body?.error
  const code = [
    typeof error === "string" ? error : error?.code,
    typeof error === "object" ? error?.type : undefined,
    body?.code,
  ]
    .filter((value) => value !== undefined)
    .map(String)
  const has = (needle: string) => code.some((value) => value === needle) || text.includes(needle)
  if (status === 402 || has("insufficient_credit"))
    return {
      status: 402,
      message: "Lutheos credits ran out. Top up the balance at lutheos.com, then send the message again.",
    }
  if (status !== 429) return
  const wait = Math.max(1, Math.ceil(seconds(retryAfterHeader) ?? 5))
  const reason = has("api_key_concurrency_exceeded")
    ? "too many requests are running at once on this key"
    : "this key sent too many requests this minute"
  return {
    status: 429,
    message: `Lutheos rate limit: ${reason}. Retrying in ${wait} s.`,
    retryAfter: wait,
  }
}

function seconds(header: string | null) {
  if (!header) return
  const value = Number(header)
  if (Number.isFinite(value)) return value
  const date = Date.parse(header)
  return Number.isNaN(date) ? undefined : Math.max(0, (date - Date.now()) / 1000)
}

const ModelsResponse = Schema.Struct({ data: Schema.Array(Schema.Unknown) })
const ModelEntry = Schema.Struct({
  id: Schema.NonEmptyString,
  reasoning: Schema.optional(Schema.Boolean),
})
const decodeModelEntry = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.NonEmptyString,
    capabilities: Schema.optional(Schema.Struct({ reasoning: Schema.optional(Schema.Boolean) })),
  }),
)
// The cached list: a JSON array of entries sorted by id, kept as a string so a refresh compares by value.
const decodeListed = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(ModelEntry)))

function fetchModels(http: HttpClient.HttpClient, baseURL: string, apiKey: string, app: App.Info) {
  return http
    .execute(
      HttpClientRequest.get(`${baseURL}/models`).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.bearerToken(apiKey),
        HttpClientRequest.setHeaders({ "User-Agent": App.useragent(app) }),
      ),
    )
    .pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(ModelsResponse)),
      // One malformed entry must not discard the whole list.
      Effect.map((response) =>
        JSON.stringify(
          response.data
            .flatMap((raw): Listed[] => {
              const item = Option.getOrUndefined(decodeModelEntry(raw))
              if (!item) return []
              const reasoning = item.capabilities?.reasoning
              return [reasoning === undefined ? { id: item.id } : { id: item.id, reasoning }]
            })
            .sort((a, b) => a.id.localeCompare(b.id)),
        ),
      ),
      Effect.timeout("10 seconds"),
    )
}

function resolveBaseURL(host: Host, input: unknown) {
  if (typeof input !== "string" || input.trim() === "") return host.baseURL
  const trimmed = input.trim().replace(/\/+$/, "")
  const parsed = URL.parse(trimmed)
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return undefined
  return trimmed
}

function configuredAPIKey(settings: Provider.Settings | undefined) {
  return typeof settings?.apiKey === "string" && settings.apiKey !== "" ? settings.apiKey : undefined
}

function configKey(host: Host, settings: Provider.Settings | undefined) {
  const apiKey = configuredAPIKey(settings)
  return `${resolveBaseURL(host, settings?.baseURL) ?? ""}:${apiKey ? SharedCache.fingerprint(apiKey) : ""}`
}

export const Plugin = define({
  id: "molly.providers",
  effect: Effect.fn(function* (ctx) {
    const providers = yield* Provider.Service
    const config = yield* Effect.serviceOption(Config.Service)
    const cache = yield* SharedCache.Service
    const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)

    yield* ctx.integration.transform((editor) => {
      for (const host of hosts) {
        const integrationID = Integration.ID.make(host.id)
        editor.update(integrationID, (integration) => {
          integration.name = host.name
        })
        editor.method.update({ integrationID, method: { type: "key" } })
        editor.method.update({ integrationID, method: { type: "env", names: [...host.env] } })
      }
    })

    // `/models` of the active account, per host. Undefined until a list loads: the table stands in meanwhile.
    const lists = new Map<string, { readonly current: string | undefined; readonly refresh: Effect.Effect<void> }>()
    for (const host of hosts) {
      const integrationID = Integration.ID.make(host.id)
      const providerID = Provider.ID.make(host.id)
      const readSettings = Effect.fnUntraced(function* () {
        const current = (yield* providers.get(providerID))?.settings
        const entries = Option.isSome(config) ? yield* config.value.entries() : []
        return foldSettings(entries, providerID, current)
      })
      const discovered = yield* ProviderRefresh.start({
        integrationID,
        initial: undefined as string | undefined,
        active: ctx.integration.connection.active(integrationID),
        reload: ctx.provider.reload(),
        load: Effect.fn("MollyHostedProviders.load")(function* (_, options) {
          const { connection, credential } = yield* activeCredential(ctx, integrationID)
          const settings = yield* readSettings()
          const apiKey = credential?.type === "key" ? credential.key : configuredAPIKey(settings)
          if (!apiKey) return { connection, value: undefined, poll: false }
          const baseURL = resolveBaseURL(host, settings?.baseURL)
          if (!baseURL) return { connection, value: undefined, poll: false }
          const access = IntegrationConnection.key(connection) ?? "settings"
          const ids = yield* cache
            .get({
              // `v2`: entries carry the reasoning flag; a plain id list cached by an older build is not read.
              key: `${host.id}:${access}:${SharedCache.fingerprint(apiKey)}:${baseURL}:v2`,
              ...options,
              load: fetchModels(http, baseURL, apiKey, ctx.app),
            })
            .pipe(Effect.orElseSucceed(() => undefined))
          return { connection, value: ids, poll: true }
        }),
      })
      lists.set(host.id, discovered)

      const state = { key: configKey(host, yield* readSettings()) }
      yield* ctx.event.subscribe({ types: ["config.updated"] }).pipe(
        Stream.runForEach(() =>
          Effect.gen(function* () {
            const next = configKey(host, yield* readSettings())
            if (next === state.key) return
            state.key = next
            yield* discovered.refresh
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )
    }

    yield* ctx.provider.transform((editor) => {
      for (const host of hosts) {
        const providerID = Provider.ID.make(host.id)
        const loaded = lists.get(host.id)?.current
        const discovered = loaded === undefined ? undefined : Option.getOrUndefined(decodeListed(loaded))
        editor.add({
          info: {
            ...Provider.Info.empty(providerID),
            name: host.name,
            integrationID: Integration.ID.make(host.id),
            package: packageName,
            settings: { baseURL: host.baseURL, provider: host.id },
          },
          models: models(host, discovered),
        })
      }
    })

    // What SubQ rejects is removed from the options before the body is built, so the body is never read back. An image
    // by link cannot be dropped without losing it, so the request it is in is marked here and answered with a clear
    // error below, before anything is sent. Keyed by Session and request kind, because a title can run beside a turn.
    // Hooks run in registration order, so a plugin loaded after this one could still set a temperature; molly's own
    // profiles skip it for a model whose capabilities say it takes none.
    const subqID = Provider.ID.make(subq.id)
    const linked = new Set<string>()
    const shape = (kind: string) => (event: Pick<SessionRequest, "sessionID" | "model" | "options" | "messages">) =>
      Effect.sync(() => {
        subqOptions(event.options)
        const key = `${event.sessionID}:${kind}`
        // A model without image input gets a note in place of the image, so only an image model is refused.
        if (subqImages(event.model.id) && linksImage(event.messages)) linked.add(key)
        else linked.delete(key)
      })
    yield* ctx.session.hook("context", shape("primary"), { providerID: subqID })
    yield* ctx.session.hook("compaction", shape("compaction"), { providerID: subqID })
    yield* ctx.session.hook("generate", shape("generate"), { providerID: subqID })
    yield* ctx.session.hook("title", shape("title"), { providerID: subqID })
    yield* ctx.session.hook(
      "http.request",
      (event) =>
        Effect.sync(() => {
          if (!linked.delete(`${event.sessionID}:${event.kind}`)) return
          event.response = Response.json(
            { error: { message: subqMessage, type: "invalid_request_error" } },
            { status: 400 },
          )
        }),
      { providerID: subqID },
    )

    yield* ctx.session.hook(
      "http.response",
      Effect.fn(function* (event) {
        const status = event.response.status
        if (status !== 402 && status !== 429) return
        const text = yield* Effect.promise(() => event.response.clone().text())
        const error = lutheosError(status, text, event.response.headers.get("retry-after"))
        if (!error) return
        yield* Effect.promise(() => event.response.body?.cancel() ?? Promise.resolve())
        // A 402 is a quota error, shown once and not retried. A 429 carries only Retry-After over, so the session waits
        // and retries; the original length and encoding describe a body this one replaces.
        const headers = error.retryAfter === undefined ? undefined : { "retry-after": String(error.retryAfter) }
        event.response = Response.json({ error: { message: error.message } }, { status: error.status, headers })
      }),
      { providerID: Provider.ID.make(lutheos.id) },
    )
  }),
} satisfies PluginInternal.InternalPlugin)
