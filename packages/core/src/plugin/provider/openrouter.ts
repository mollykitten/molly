import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Schema, Stream } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { App } from "../../app.js"
import { Config } from "../../config.js"
import { Integration } from "../../integration.js"
import { IntegrationConnection } from "../../integration/connection.js"
import { Model } from "../../model.js"
import { Provider } from "../../provider.js"
import { SharedCache } from "../../shared-cache.js"
import type { PluginInternal } from "../internal.js"
import { foldSettings } from "./configured.js"
import { activeCredential } from "./credential-settings.js"
import { ProviderRefresh } from "./refresh.js"
import { MollyBrand } from "../molly/brand.js"
import { TeamModels } from "@opencode/plugin-team/models"

const integrationID = Integration.ID.make("openrouter")
const openrouterPackage = "@opencode/ai/providers/openrouter"
const defaultBaseURL = "https://openrouter.ai/api/v1"

const UserModelsResponse = Schema.Struct({ data: Schema.Array(Schema.Unknown) })
const decodeUserModel = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.NonEmptyString }))

export const OpenRouterPlugin = define({
  id: "opencode.provider.openrouter",
  effect: Effect.fn(function* (ctx) {
    const providers = yield* Provider.Service
    const config = yield* Effect.serviceOption(Config.Service)
    const cache = yield* SharedCache.Service
    const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
    const readSettings = Effect.fnUntraced(function* () {
      const current = (yield* providers.get(Provider.ID.openrouter))?.settings
      const entries = Option.isSome(config) ? yield* config.value.entries() : []
      return foldSettings(entries, Provider.ID.openrouter, current)
    })
    const discovered = yield* ProviderRefresh.start({
      integrationID,
      initial: undefined as ReadonlySet<string> | undefined,
      active: ctx.integration.connection.active(integrationID),
      reload: ctx.model.reload(),
      load: Effect.fn("OpenRouterPlugin.load")(function* (_, options) {
        const { connection, credential } = yield* activeCredential(ctx, integrationID)
        const settings = yield* readSettings()
        const apiKey = credential?.type === "key" ? credential.key : configuredAPIKey(settings)
        if (!apiKey) return { connection, value: undefined, poll: false }
        const baseURL = resolveBaseURL(settings?.baseURL)
        if (!baseURL) return { connection, value: undefined, poll: false }
        const allowed = yield* cache
          .get({
            key: modelsKey(connection, apiKey, baseURL),
            ...options,
            load: fetchUserModels(http, baseURL, apiKey, ctx.app),
          })
          .pipe(Effect.orElseSucceed(() => undefined))
        return { connection, value: allowed, poll: true }
      }),
    })

    const configState = { key: configKey(yield* readSettings()) }
    yield* ctx.event.subscribe({ types: ["config.updated"] }).pipe(
      Stream.runForEach(() =>
        Effect.gen(function* () {
          const next = configKey(yield* readSettings())
          if (next === configState.key) return
          configState.key = next
          yield* discovered.refresh
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )

    yield* ctx.provider.transform((evt) => {
      for (const item of evt.list()) {
        if (item.provider.package !== openrouterPackage) continue
        evt.update(item.provider.id, (provider) => {
          provider.headers = { ...provider.headers, ...MollyBrand.referer() }
        })
      }
    })

    yield* ctx.model.transform((models) => {
      const allowed = discovered.current
      if (!allowed) return
      // Narrowing here rather than in the provider catalog keeps every catalog model available as the base
      // of a model the user configures explicitly; ConfigProviderPlugin reapplies those after this transform.
      for (const model of models.provider.get(Provider.ID.openrouter)?.models.values() ?? []) {
        if (!allowed.has(model.modelID ?? model.id)) models.remove(Provider.ID.openrouter, model.id)
      }
    })

    // The brain's model for a new session when nobody chose one (a `model` in config, or another provider's own default,
    // set earlier or later, wins): the first of `TeamModels.brain` this account can use. No Claude model is ever the default;
    // while OpenRouter is not connected the model is not enabled and `Model.default` falls through to whatever is.
    yield* ctx.model.transform((models) => {
      if (models.default.get()) return
      const id = TeamModels.brain
        .flatMap((ref) => TeamModels.idOf(TeamModels.OPENROUTER, ref) ?? [])
        .map((id) => Model.ID.make(id))
        .find((id) => models.get(Provider.ID.openrouter, id)?.enabled === true)
      if (id !== undefined) models.default.set(Provider.ID.openrouter, id)
    })
  }),
} satisfies PluginInternal.InternalPlugin)

function fetchUserModels(http: HttpClient.HttpClient, baseURL: string, apiKey: string, app: App.Info) {
  return http
    .execute(
      HttpClientRequest.get(`${baseURL}/models/user?output_modalities=all`).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.bearerToken(apiKey),
        HttpClientRequest.setHeaders({
          ...MollyBrand.referer(),
          "User-Agent": App.useragent(app),
        }),
      ),
    )
    .pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(UserModelsResponse)),
      // Decode each item tolerantly so one malformed entry cannot discard the whole list.
      Effect.map(
        (response): ReadonlySet<string> =>
          new Set(
            response.data.flatMap((raw) => {
              const model = Option.getOrUndefined(decodeUserModel(raw))
              return model ? [model.id] : []
            }),
          ),
      ),
      Effect.timeout("10 seconds"),
    )
}

function modelsKey(
  connection: Parameters<typeof IntegrationConnection.key>[0],
  apiKey: string,
  baseURL: string,
) {
  const access = IntegrationConnection.key(connection) ?? "settings"
  return `openrouter:${access}:${SharedCache.fingerprint(apiKey)}:${baseURL}`
}

function configuredAPIKey(settings: Provider.Settings | undefined) {
  return typeof settings?.apiKey === "string" && settings.apiKey !== "" ? settings.apiKey : undefined
}

function resolveBaseURL(input: unknown) {
  if (typeof input !== "string" || input.trim() === "") return defaultBaseURL
  const trimmed = input.trim().replace(/\/+$/, "")
  const parsed = URL.parse(trimmed)
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return undefined
  return trimmed
}

function configKey(settings: Provider.Settings | undefined) {
  const apiKey = configuredAPIKey(settings)
  return `${resolveBaseURL(settings?.baseURL) ?? ""}:${apiKey ? SharedCache.fingerprint(apiKey) : ""}`
}
