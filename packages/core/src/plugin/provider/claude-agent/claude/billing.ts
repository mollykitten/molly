export * as ClaudeBilling from "./billing.js"

import type { AccountInfo } from "@anthropic-ai/claude-agent-sdk"

/** Who pays for a chat: the user's Claude subscription, or an API account (key, token, gateway or cloud). */
export type Billing = "subscription" | "api"

// Anything here makes `claude` talk to an API account or another endpoint, whatever login it also has.
const API_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"] as const

/**
 * `"api"` as soon as the settings or the shell name a key, token or base URL, because `claude` bills the API then. With
 * none of those, the login check decides: only Anthropic's own login with no API key source is the subscription.
 * `undefined` means not known yet (nothing says API, and `claude` has not been checked).
 */
export function of(input: {
  /** What `connectionEnv` made from the provider and model settings. */
  readonly connection: Readonly<Record<string, string>>
  /** The shell environment `claude` is started with. */
  readonly env: Readonly<Record<string, string | undefined>>
  /** The last login check, when there is one. */
  readonly account?: AccountInfo
}): Billing | undefined {
  for (const name of API_ENV) if (input.connection[name] || input.env[name]) return "api"
  const account = input.account
  if (!account) return undefined
  if (account.apiProvider !== undefined && account.apiProvider !== "firstParty") return "api"
  if (account.apiKeySource !== undefined) return "api"
  // A token named after one of the variables above came from the shell, not from the subscription login.
  if (account.tokenSource?.startsWith("ANTHROPIC_")) return "api"
  return "subscription"
}
