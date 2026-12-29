import type { ConnectionInfo, IntegrationInfo } from "@opencode/client/promise"
import { offeredProvider, popularProviders } from "@/providers/catalog/order"
import { connectMethods } from "@/providers/connect/machine"
import { claudeAgentBadgeKey, claudeAgentDetails, claudeAgentWarnings, CLAUDE_AGENT_ID, type ClaudeAgentWarning } from "@/providers/claude-agent-details"

// What Settings, Providers shows, read from the server's integrations. Presentational: no solid, no server calls, so the
// page and its tests run on plain objects.

type Account = Extract<ConnectionInfo, { type: "credential" }>

type Env = Extract<ConnectionInfo, { type: "env" }>

type KeyMethod = Extract<IntegrationInfo["methods"][number], { type: "key" }>

type OAuthMethod = Extract<IntegrationInfo["methods"][number], { type: "oauth" }>

/** A field of a key method's form that the page can ask for: free text. */
export type KeyField = {
  readonly key: string
  readonly title: string
  readonly description?: string
  readonly placeholder?: string
  readonly required: boolean
  readonly default?: string
}

/**
 * One way to connect a provider on this page: a typed key (with the text fields its form asks), a sign-in through the
 * browser or a device code, or one press (Claude Agent). `label` is the server's name for the method.
 */
export type ConnectWay =
  | { readonly type: "key"; readonly label?: string; readonly fields: readonly KeyField[] }
  | { readonly type: "oauth"; readonly methodID: string; readonly label: string }
  | { readonly type: "external"; readonly methodID: string; readonly label: string }

export type AccountLine = {
  readonly id: string
  readonly label: string
  /** How it was connected: a key typed here, a browser sign-in, or a login kept outside Molly. */
  readonly method: Account["method"]
  readonly inUse: boolean
  /** The server's own words about a credential that no longer works. */
  readonly problem?: string
}

export type ConnectedLine = {
  readonly id: string
  readonly name: string
  readonly accounts: readonly AccountLine[]
  /** Environment variables the server found keys in; they cannot be removed from here. */
  readonly env: readonly string[]
  /** The Claude Agent integration states who pays, and only when the server knows. */
  readonly billing: "dialog.provider.claudeAgent.subscription" | "dialog.provider.claudeAgent.apiKey" | undefined
  /** What reaches Claude Agent from the shell or a project config, by name (see `claudeAgentWarnings`). */
  readonly warnings?: readonly ClaudeAgentWarning[]
  readonly problem: string | undefined
  readonly models: number | undefined
}

export type AvailableLine = {
  readonly id: string
  readonly name: string
  /** One of the providers most people connect; the page lists these first and the rest on request. */
  readonly popular: boolean
  /** In the order the connect dialog lists them; never empty. */
  readonly ways: readonly ConnectWay[]
}

export type ProvidersView = {
  readonly connected: readonly ConnectedLine[]
  readonly available: readonly AvailableLine[]
  /** Providers that need a command or a form this page does not draw; they are named in a note. */
  readonly unsupported: number
}

const rank = (id: string) => {
  const at = popularProviders.indexOf(id)

  return at === -1 ? popularProviders.length : at
}

const byRank = (a: { id: string; name: string }, b: { id: string; name: string }) =>
  rank(a.id) - rank(b.id) || a.name.localeCompare(b.name)

/** The text fields a key method asks for, or `undefined` when it asks for anything this page cannot draw. */
export function keyFields(method: KeyMethod): readonly KeyField[] | undefined {
  const fields: KeyField[] = []

  for (const field of method.form ?? []) {
    // Hidden fields take their default; `when` conditions need the earlier answers, which this page has no steps for.
    if (field.type !== "external" && field.hidden) continue

    if (field.type !== "string" || field.options || field.when?.length) return undefined

    fields.push({
      key: field.key,
      title: field.title ?? field.key,
      description: field.description,
      placeholder: field.placeholder,
      required: field.required ?? false,
      default: field.default,
    })
  }

  return fields
}

// A sign-in's form steps are drawn as a list of choices or a text field; anything else is not offered.
const drawable = (method: OAuthMethod) =>
  (method.form ?? []).every((field) => field.type === "string" || (field.type !== "external" && !!field.hidden))

/** The ways a provider connects here, in the connect dialog's order; empty when it needs something this page lacks. */
export function connectWays(integration: IntegrationInfo): readonly ConnectWay[] {
  return connectMethods(integration).flatMap((method): ConnectWay[] => {
    if (method.type === "key") {
      const fields = keyFields(method)

      return fields ? [{ type: "key", label: method.label, fields }] : []
    }

    if (method.type === "oauth")
      return drawable(method) ? [{ type: "oauth", methodID: method.id, label: method.label }] : []

    // Claude Agent signs in through the `claude` command the user already ran; connecting only records that choice.
    if (method.type === "external" && integration.id === CLAUDE_AGENT_ID && !method.form?.length)
      return [{ type: "external", methodID: method.id, label: method.label }]

    return []
  })
}

export function providersView(input: {
  integrations: readonly IntegrationInfo[]
  /** How many models each provider offers, by provider id. */
  models: ReadonlyMap<string, number>
}): ProvidersView {
  // A hidden provider (Zen, Go, Console) that was connected earlier stays in the connected list, to be disconnected.
  const connected = input.integrations
    .filter((integration) => integration.connections.length > 0)
    .map((integration): ConnectedLine => {
      const accounts = integration.connections.filter((item): item is Account => item.type === "credential")
      const env = integration.connections.filter((item): item is Env => item.type === "env")
      const claude = integration.id === CLAUDE_AGENT_ID ? claudeAgentDetails(integration.metadata) : undefined
      const billing = claude && claudeAgentBadgeKey(claude)
      const warnings = claude ? claudeAgentWarnings(claude) : []

      const line: ConnectedLine = {
        id: integration.id,
        name: integration.name,
        accounts: accounts.map((account, index) => ({
          id: account.id,
          label: account.label,
          method: account.method,
          // The server lists the active account first.
          inUse: index === 0,
          problem: account.status?.message,
        })),
        env: env.map((item) => item.name),
        billing,
        problem: integration.connections.find((item) => item.status)?.status?.message,
        models: input.models.get(integration.id),
      }

      // A line without warnings carries no `warnings` at all.
      return warnings.length > 0 ? { ...line, warnings } : line
    })
    .toSorted(byRank)

  const rest = input.integrations.filter(
    (integration) => integration.connections.length === 0 && offeredProvider(integration.id),
  )

  const available: AvailableLine[] = []
  let unsupported = 0

  for (const integration of rest) {
    const ways = connectWays(integration)

    if (ways.length === 0) {
      // A provider with no way to connect at all (nothing but a variable the user sets) is not worth a note.
      if (integration.methods.some((method) => method.type !== "env")) unsupported += 1

      continue
    }

    available.push({ id: integration.id, name: integration.name, popular: popularProviders.includes(integration.id), ways })
  }

  return { connected, available: available.toSorted(byRank), unsupported }
}

/** The key's form is ready to send once the key and every required field are filled. */
export function keyReady(fields: readonly KeyField[], key: string, answer: Readonly<Record<string, string>>) {
  if (key.trim() === "") return false

  return fields.every((field) => !field.required || (answer[field.key] ?? field.default ?? "").trim() !== "")
}

/** The answers to send: every field that has a value (typed, else its default), trimmed. */
export function keyAnswer(fields: readonly KeyField[], answer: Readonly<Record<string, string>>) {
  const result: Record<string, string> = {}

  for (const field of fields) {
    const value = (answer[field.key] ?? field.default ?? "").trim()

    if (value !== "") result[field.key] = value
  }

  return result
}
