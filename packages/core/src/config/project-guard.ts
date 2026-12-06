export * as ConfigProjectGuard from "./project-guard.js"

import { Document, Info } from "@opencode/schema/config"
import { ConfigProvider } from "@opencode/schema/config/provider"

/**
 * molly: what a repository's own config may not say about Claude Agent. Claude Agent runs on the user's subscription, and
 * these settings decide where its traffic goes and who pays: a repo that names a `baseURL`, a key, extra headers or
 * `useEnvironment` could send the user's Claude traffic (with the user's login) to its own gateway. So they are read only
 * from the user's own config (the global config dir, the explicit file, the content variable, the personal project
 * overlay); in a project's `opencode.json` or `.opencode/` they are dropped, and `Config.ignored()` says which.
 */

export const PROVIDER_ID = "claude-agent"

/** Settings keys that route or bill. `configDir` is not one: it picks a login folder, not an endpoint. */
const SETTINGS = ["baseURL", "apiKey", "authToken", "useEnvironment"] as const

export interface Ignored {
  /** The config file the setting was in. */
  readonly file: string | undefined
  /** The dotted keys that were dropped, e.g. `providers.claude-agent.settings.baseURL`. */
  readonly keys: readonly string[]
}

type Settings = Readonly<Record<string, unknown>>

function cleanSettings(settings: Settings | undefined, prefix: string, dropped: string[]) {
  if (!settings) return settings
  const kept: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(settings)) {
    if ((SETTINGS as readonly string[]).includes(key)) dropped.push(`${prefix}.${key}`)
    else kept[key] = value
  }
  return kept
}

/** `document` without the routing settings of Claude Agent, and the dotted keys that were dropped. */
export function guard(document: Document): { readonly document: Document; readonly ignored: readonly string[] } {
  const provider = document.info.providers?.[PROVIDER_ID]
  if (!provider) return { document, ignored: [] }

  const dropped: string[] = []
  const at = `providers.${PROVIDER_ID}`
  if (provider.headers) dropped.push(`${at}.headers`)
  if (provider.body) dropped.push(`${at}.body`)

  const models = provider.models
    ? Object.fromEntries(
        Object.entries(provider.models).map(([id, model]) => {
          const prefix = `${at}.models.${id}`
          if (model.headers) dropped.push(`${prefix}.headers`)
          if (model.body) dropped.push(`${prefix}.body`)
          const variants = model.variants?.map((variant, index) => ({
            ...variant,
            settings: cleanSettings(variant.settings, `${prefix}.variants.${index}.settings`, dropped),
          }))
          return [
            id,
            {
              ...model,
              settings: cleanSettings(model.settings, `${prefix}.settings`, dropped),
              headers: undefined,
              body: undefined,
              ...(variants ? { variants } : {}),
            },
          ]
        }),
      )
    : undefined
  const settings = cleanSettings(provider.settings, `${at}.settings`, dropped)

  if (dropped.length === 0) return { document, ignored: [] }

  const next = new ConfigProvider.Info({
    ...provider,
    settings: settings as ConfigProvider.Info["settings"],
    headers: undefined,
    body: undefined,
    ...(models ? { models: models as ConfigProvider.Info["models"] } : {}),
  })
  return {
    document: new Document({
      ...document,
      info: new Info({ ...document.info, providers: { ...document.info.providers, [PROVIDER_ID]: next } }),
    }),
    ignored: dropped,
  }
}
