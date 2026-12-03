import { Effect } from "effect"
import { define } from "@opencode/plugin/effect/plugin"
import { Integration } from "../../integration.js"
import type { Provider } from "../../provider.js"
import { MollyBrand } from "../molly/brand.js"

/** A provider whose endpoints expect OpenCode's attribution headers. */
interface Attribution {
  /** The endpoint package and, when given, the exact base URL that receive the headers. */
  readonly match: { readonly package: string; readonly baseURL?: string }
  readonly headers: Readonly<Record<string, string>>
  /** Headers only filled in: a value the user configured stays, or every header does. */
  readonly userWins?: true | ReadonlyArray<string>
  /** Stamps only a provider with a configured integration, and only while it is active. */
  readonly configuredOnly?: boolean
  readonly activeOnly?: boolean
}

/**
 * The attribution headers each provider's endpoints expect, in one table: the match, the merge order and the extra
 * gates are the same for all of them. Every row still becomes its own plugin, with its own id and registration slot.
 */
// molly: a function, so the Molly packaged app's brand (`OPENCODE_BRAND`) is read when a plugin starts, not at import.
const attribution = () => {
  const referer = MollyBrand.referer()
  const product = MollyBrand.product()
  return {
    kilo: {
      match: { package: "@opencode/ai/providers/openai-compatible", baseURL: "https://api.kilo.ai/api/gateway" },
      headers: referer,
    },
    zenmux: {
      match: { package: "@opencode/ai/providers/openai-compatible", baseURL: "https://zenmux.ai/api/v1" },
      headers: referer,
      userWins: true,
    },
    nvidia: {
      match: { package: "@opencode/ai/providers/openai-compatible", baseURL: "https://integrate.api.nvidia.com/v1" },
      headers: { ...referer, "X-BILLING-INVOKE-ORIGIN": product.title },
      userWins: ["X-BILLING-INVOKE-ORIGIN"],
    },
    cerebras: {
      match: { package: "@opencode/ai/providers/cerebras" },
      headers: { "X-Cerebras-3rd-Party-Integration": product.slug },
    },
    llmgateway: {
      match: { package: "@opencode/ai/providers/openai-compatible", baseURL: "https://api.llmgateway.io/v1" },
      headers: { ...referer, "X-Source": product.slug },
      configuredOnly: true,
      activeOnly: true,
    },
  } satisfies Record<string, Attribution>
}

const plugin = (id: string, pick: (rules: ReturnType<typeof attribution>) => Attribution) =>
  define({
    id,
    effect: Effect.fn(function* (ctx) {
      const rule = pick(attribution())
      const configured = rule.configuredOnly ? yield* configuredIntegrations() : undefined
      yield* ctx.provider.transform((evt) => {
        for (const item of evt.list()) {
          if (!matches(item.provider, rule, configured)) continue
          evt.update(item.provider.id, (provider) => {
            provider.headers = stamp(rule, provider.headers)
          })
        }
      })
    }),
  })

const configuredIntegrations = Effect.fn(function* () {
  const integrations = yield* Integration.Service
  return new Set((yield* integrations.list()).map((integration) => integration.id))
})

const matches = (provider: Provider.Info, rule: Attribution, configured: ReadonlySet<string> | undefined) => {
  if (rule.activeOnly && provider.activation === "disabled") return false
  if (provider.package !== rule.match.package) return false
  if (rule.match.baseURL !== undefined && provider.settings?.baseURL !== rule.match.baseURL) return false
  return configured === undefined || configured.has(Integration.ID.make(provider.id))
}

const stamp = (rule: Attribution, current: Readonly<Record<string, string>> | undefined) => {
  const kept = new Set(rule.userWins === true ? Object.keys(rule.headers) : (rule.userWins ?? []))
  const headers: Record<string, string> = { ...current }
  for (const [key, value] of Object.entries(rule.headers)) {
    if (kept.has(key) && current?.[key] !== undefined) continue
    headers[key] = value
  }
  return headers
}

export const CerebrasPlugin = plugin("opencode.provider.cerebras", (rules) => rules.cerebras)
export const KiloPlugin = plugin("opencode.provider.kilo", (rules) => rules.kilo)
export const LLMGatewayPlugin = plugin("opencode.provider.llmgateway", (rules) => rules.llmgateway)
export const NvidiaPlugin = plugin("opencode.provider.nvidia", (rules) => rules.nvidia)
export const ZenmuxPlugin = plugin("opencode.provider.zenmux", (rules) => rules.zenmux)
