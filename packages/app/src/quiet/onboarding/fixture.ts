import { popularProviders } from "@/providers/catalog/order"
import type { ProvidersView } from "../settings/providers-view"
import type { FolderRow } from "./steps"

// Sample content for the first-run setup: the Lab renders the real screens on it. Invented names and paths; no keys, no
// accounts, nothing that looks like a secret.

export const folders: readonly FolderRow[] = [
  { key: "p1", name: "relay-kit", path: "/Users/ada/dev/relay-kit" },
  { key: "p2", name: "harbor-ui", path: "/Users/ada/dev/harbor-ui" },
  { key: "p3", name: "field-notes", path: "/Users/ada/Documents/field-notes" },
]

/** A folder the sample picker "chooses". */
export const picked: FolderRow = { key: "p4", name: "ledger-sync", path: "/Users/ada/dev/ledger-sync" }

const anthropic = {
  id: "anthropic",
  name: "Anthropic",
  accounts: [{ id: "acct-1", label: "API key", method: "key" as const, inUse: true }],
  env: [],
  billing: undefined,
  problem: undefined,
  models: 9,
}

const claude = {
  id: "claude-agent",
  name: "Claude Agent",
  accounts: [{ id: "acct-2", label: "Claude Agent", method: "external" as const, inUse: true }],
  env: [],
  billing: "dialog.provider.claudeAgent.subscription" as const,
  problem: undefined,
  models: 3,
}

const key = { type: "key" as const, fields: [] }

const rank = (id: string) => {
  const at = popularProviders.indexOf(id)

  return at === -1 ? popularProviders.length : at
}

const openrouter = {
  id: "openrouter",
  name: "OpenRouter",
  accounts: [{ id: "acct-3", label: "API key", method: "key" as const, inUse: true }],
  env: [],
  billing: undefined,
  problem: undefined,
  models: 312,
}

/**
 * The providers list as the server would send it; Claude Agent moves to the connected ones once it is checked, OpenRouter
 * once its key is saved.
 */
export const providersView = (claudeConnected: boolean, openrouterConnected = false): ProvidersView => ({
  connected: [...(openrouterConnected ? [openrouter] : []), ...(claudeConnected ? [claude] : []), anthropic],
  // In the shared popularity order (OpenRouter first), as the page puts them for the real server's list.
  available: [
    ...(claudeConnected
      ? []
      : [{ id: "claude-agent", name: "Claude Agent", popular: true, ways: [{ type: "external" as const, methodID: "claude-login", label: "Claude Code login" }] }]),
    { id: "openai", name: "OpenAI", popular: true, ways: [key] },
    { id: "google", name: "Google", popular: true, ways: [key] },
    ...(openrouterConnected ? [] : [{ id: "openrouter", name: "OpenRouter", popular: true, ways: [key] }]),
    { id: "mistral", name: "Mistral", popular: false, ways: [key] },
  ].toSorted((a, b) => rank(a.id) - rank(b.id)),
  unsupported: 2,
})
