export * as MollyPrivacy from "./privacy.js"

// molly: what Molly asks OpenRouter to do with the prompts of its own helper calls. A helper call is a stateless
// `generate.text`: the Auto reviewer (which reads the command, the paths and the user's recent messages), the shell
// classifier and the judge. They are not the user's conversation, so they get the strict routing by default.

/** The setting. `deny` (the default) and `allow` (off); read per call, like `MOLLY_CAP_*`. */
export const ENV = "MOLLY_OPENROUTER_DATA_COLLECTION"

const OFF = new Set(["allow", "off", "0", "false", "no"])

/** Whether helper calls ask OpenRouter for providers that do not train on prompts. */
export const helpersDeny = (env: Record<string, string | undefined> = process.env) =>
  !OFF.has(env[ENV]?.trim().toLowerCase() ?? "")

/**
 * The provider options of a helper call. OpenRouter's `provider.data_collection: "deny"` keeps a request to endpoints that
 * do not store or train on the data; `allow_fallbacks` stays at OpenRouter's default (true), and a fallback is chosen only
 * among the endpoints that meet the same condition, so a fallback never carries the request to a provider that collects.
 * When no endpoint of the model qualifies OpenRouter answers 404, and every caller of a helper call treats a failure as
 * "ask the person" (the Auto reviewer fails closed), never as an approval.
 */
export function helperOptions(
  providerID: string,
  env: Record<string, string | undefined> = process.env,
): { readonly provider: { readonly data_collection: "deny" } } | undefined {
  return providerID === "openrouter" && helpersDeny(env) ? { provider: { data_collection: "deny" } } : undefined
}
