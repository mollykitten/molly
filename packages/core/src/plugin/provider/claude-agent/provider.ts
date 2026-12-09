export * as ClaudeProvider from "./provider.js"

import type { AccountInfo } from "@anthropic-ai/claude-agent-sdk"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Schema, Stream, SubscriptionRef } from "effect"
import { Model } from "../../../model.js"
import { Provider } from "../../../provider.js"
import type { ClaudeIO } from "./claude/io.js"
import type { ClaudeProbe } from "./claude/probe.js"
import { ClaudeQueryOptions } from "./claude/query-options.js"
import type { ClaudeStatus } from "./claude/status.js"

export const ID = Provider.ID.claudeAgent
export const PACKAGE = "@opencode/claude-agent"

// The model list we keep between starts, so opencode can list models without running `claude`
const CatalogModel = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  efforts: Schema.Array(Schema.String),
  contextWindow: Schema.optionalKey(Schema.Number),
  resolvedModel: Schema.optionalKey(Schema.String),
  hidden: Schema.optionalKey(Schema.Boolean),
})
type CatalogModel = typeof CatalogModel.Type
const Catalog = Schema.Struct({
  priceSource: Schema.optionalKey(Provider.ID),
  models: Schema.Array(CatalogModel),
})
type Catalog = typeof Catalog.Type
const CATALOG_KEY = "models"

// Mantle is Bedrock serving Anthropic's API, and opencode drops most of its `anthropic.…` IDs from Bedrock's list,
// so it uses Anthropic's prices.
const PRICE_SOURCES: Partial<Record<NonNullable<AccountInfo["apiProvider"]>, Provider.ID>> = {
  firstParty: Provider.ID.anthropic,
  anthropicAws: Provider.ID.anthropic,
  anthropicGoogleCloud: Provider.ID.anthropic,
  mantle: Provider.ID.anthropic,
  bedrock: Provider.ID.amazonBedrock,
  vertex: Provider.ID.googleVertex,
  foundry: Provider.ID.azure,
}

export const register = Effect.fn("ClaudeProvider.register")(function* (
  ctx: Context,
  status: ClaudeStatus.Interface,
  io: ClaudeIO.Interface,
) {
  const saved = Schema.decodeUnknownOption(Catalog)(yield* ctx.storage.get(CATALOG_KEY))
  const current = { catalog: Option.getOrElse(saved, (): Catalog => ({ models: [] })) }

  yield* ctx.provider.transform((editor) => {
    const source = current.catalog.priceSource
    const prices = source ? editor.get(source)?.models : undefined
    const listPrices = editor.get(Provider.ID.anthropic)?.models
    editor.add({
      info: {
        id: ID,
        name: "Claude Agent",
        activation: "auto",
        package: Provider.aisdk(PACKAGE),
      },
      models: current.catalog.models.map((model) => toModel(model, prices, listPrices)),
    })
  })

  const checked = new Set<string>()
  yield* SubscriptionRef.changes(status.state).pipe(
    Stream.runForEach((state) =>
      Effect.gen(function* () {
        if (state.type !== "ready") return
        const env = yield* connection(ctx)
        // molly: a base URL in the shell counts only when the option passes it on to Claude
        const shell = env[ClaudeQueryOptions.USE_ENVIRONMENT] === "1" ? io.env().ANTHROPIC_BASE_URL : undefined
        const baseURL = env.ANTHROPIC_BASE_URL ?? shell
        // Another project folder may have saved IDs since this one loaded
        const stored = Schema.decodeUnknownOption(Catalog)(yield* ctx.storage.get(CATALOG_KEY))
        const next = {
          priceSource: priceSource(state.probe.account, baseURL),
          models: fromClaude(state.probe.models, Option.getOrElse(stored, () => current.catalog).models),
        }
        const unknown = next.models.filter(
          (model) => !model.hidden && model.contextWindow === undefined && !checked.has(model.id),
        )
        if (state.fromChat && unknown.length > 0) {
          for (const model of unknown) checked.add(model.id)
          yield* status.refresh().pipe(Effect.forkScoped)
        }
        if (JSON.stringify(next) === JSON.stringify(current.catalog)) return
        current.catalog = next
        yield* ctx.storage.set(CATALOG_KEY, current.catalog)
        yield* ctx.provider.reload()
      }),
    ),
    Effect.forkScoped,
  )

  // Without a saved list there is no model to pick, so the first message that would fill it can never be sent.
  if (current.catalog.models.length === 0 && (yield* ctx.integration.connection.active(ID))) {
    yield* status.refresh().pipe(Effect.forkScoped)
  }
})

export const connection = Effect.fn("ClaudeProvider.connection")(function* (ctx: Context) {
  const provider = yield* ctx.provider.get({ providerID: ID }).pipe(Effect.option)
  if (Option.isNone(provider)) return {}
  const info = provider.value.data
  return ClaudeQueryOptions.connectionEnv({ settings: info.settings, headers: info.headers, body: info.body })
})

export const configDirs = Effect.fn("ClaudeProvider.configDirs")(function* (ctx: Context) {
  const provider = yield* ctx.provider.get({ providerID: ID }).pipe(Effect.option)
  if (Option.isNone(provider)) return []
  return ClaudeQueryOptions.accountDirs(provider.value.data.settings?.configDir)
})

// Claude Code lists Fable under whatever name the chat was started with, and each account caches its own list, while a
// chat or the config may hold any ID that was ever listed. So no ID is dropped, and a model already offered under one
// ID keeps it when Claude Code lists it under another.
// Context windows only come from the full check, so a chat's startup report keeps the saved ones.
function fromClaude(models: readonly ClaudeProbe.Model[], saved: readonly CatalogModel[]): CatalogModel[] {
  // "default" follows Claude Code's own default, which can change under a running opencode session
  const listed = models.filter((model) => model.value !== "default")
  const result = new Map<string, CatalogModel>()
  for (const model of listed) {
    const own = saved.find((item) => item.id === model.value)
    const offered =
      own && !own.hidden
        ? undefined
        : saved.find(
            (item) =>
              !item.hidden &&
              item.resolvedModel !== undefined &&
              item.resolvedModel === model.resolvedModel &&
              // An alias that is still listed has moved to another version, and this row is the old one
              !listed.some((other) => other.value === item.id),
          )
    const entry = {
      id: model.value,
      name: model.displayName,
      efforts: model.supportedEffortLevels ?? [],
      contextWindow: model.contextWindow ?? (offered ?? own)?.contextWindow,
      resolvedModel: model.resolvedModel,
    }
    if (offered) result.set(offered.id, { ...entry, id: offered.id })
    result.set(entry.id, offered ? { ...entry, hidden: true } : entry)
  }
  // molly: Claude Code lists a current model under its alias only (`sonnet`), and names the version it stands for in
  // `resolvedModel` (`claude-sonnet-5-5`). That version is a model of its own to anything that holds its ID (a Claude
  // Desktop preset, a config, an API user), and a chat can run it, so it is listed after the aliases, named by its ID.
  // It comes from what Claude reports on every check, so the next version needs no change here, and the row of the version
  // an alias has moved on from stays but is marked deprecated, like any ID Claude stops listing.
  for (const model of listed) {
    const id = model.resolvedModel
    if (!id || result.has(id)) continue
    const alias = result.get(model.value)
    const contextWindow = alias?.contextWindow ?? saved.find((item) => item.id === id)?.contextWindow
    result.set(id, {
      id,
      name: `${alias?.name ?? model.displayName} (${id})`,
      efforts: alias?.efforts ?? model.supportedEffortLevels ?? [],
      ...(contextWindow === undefined ? {} : { contextWindow }),
      resolvedModel: id,
    })
  }
  for (const model of saved) {
    if (!result.has(model.id)) result.set(model.id, { ...model, hidden: true })
  }
  return [...result.values()]
}

// A subscription covers usage, and a custom base URL or an enterprise gateway can bill anything, so they show no cost.
function priceSource(account: AccountInfo, baseURL: string | undefined) {
  if (baseURL) return
  if (account.apiProvider === undefined) return
  if (account.apiProvider === "firstParty" && account.apiKeySource === undefined) return
  return PRICE_SOURCES[account.apiProvider]
}

function toModel(
  model: CatalogModel,
  prices: ReadonlyMap<string, Model.Info> | undefined,
  listPrices: ReadonlyMap<string, Model.Info> | undefined,
): Model.Info {
  const defaults = Model.Info.default(ID, Model.ID.make(model.id))
  // The 1M context version's price tiers are on the base model
  const id = (model.resolvedModel ?? model.id).replace(/\[1m\]$/, "")
  // Mantle names models `anthropic.claude-…`, and Vertex lists current models as `claude-…@default`
  const find = (models: ReadonlyMap<string, Model.Info> | undefined) =>
    models?.get(id) ?? models?.get(id.replace(/^anthropic\./, "")) ?? models?.get(`${id}@default`)
  const priced = find(prices)
  // molly: with no price of its own (a subscription, a base URL) the model still has Anthropic's list price, so models
  // can be compared by it (a sub-session may not run on a dearer one); no session cost is counted from it.
  const listCost = priced ? undefined : find(listPrices)?.cost
  return {
    ...defaults,
    name: model.name,
    // The SDK reports context windows before a prompt, but not output limits. 0 means unknown in OpenCode.
    limit: { context: model.contextWindow ?? defaults.limit.context, output: 0 },
    // OpenCode picks the title model by family (Model.small).
    family: model.id.includes("haiku") ? Model.Family.make("claude-haiku") : undefined,
    capabilities: { tools: true, input: ["text", "image", "pdf"], output: ["text"] },
    variants: model.efforts.map((effort) => ({ id: Model.VariantID.make(effort), settings: { effort } })),
    cost: priced?.cost ?? [],
    ...(listCost && listCost.length > 0 ? { experimental: { listCost } } : {}),
    // opencode keeps a deprecated model out of its pickers and still runs chats on it
    status: model.hidden ? "deprecated" : defaults.status,
  }
}
