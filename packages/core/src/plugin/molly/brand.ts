export * as MollyBrand from "./brand.js"

// molly: what the server tells model providers about itself. The packaged Molly app sets `OPENCODE_BRAND=molly` for the
// server it starts (`mollyServiceEnv`); without it every function here returns upstream's value, so merging upstream
// stays cheap and an installed OpenCode is unaffected.

/** Whether this server runs for the packaged Molly app. Read per call, like `OPENCODE_DISABLE_FREE_MODELS`. */
export const active = () => process.env.OPENCODE_BRAND === "molly"

/** The attribution OpenRouter, Kilo, ZenMux, NVIDIA and LLMGateway read. Upstream's is `https://opencode.ai/` / `opencode`. */
export const referer = () =>
  active()
    ? { "HTTP-Referer": "https://kitten.software/molly", "X-Title": "Molly" }
    : { "HTTP-Referer": "https://opencode.ai/", "X-Title": "opencode" }

/** The product name partner programs (NVIDIA, Cerebras, LLMGateway) are told. */
export const product = () => (active() ? { title: "Molly", slug: "molly" } : { title: "OpenCode", slug: "opencode" })

/** OpenCode's own gateway (Zen and Go) reads session attribution; nothing else needs it. */
const gateways: ReadonlySet<string> = new Set(["opencode", "opencode-go"])
/** Read in-process by the Claude Code provider to find its conversation; it never reaches a network. */
const inProcess: ReadonlySet<string> = new Set(["claude-agent"])
/** Fireworks routes by `x-session-affinity` to reuse its prompt cache. Providers that need a header for caching stay here. */
const cacheHeader: ReadonlySet<string> = new Set(["fireworks-ai", "fireworks"])

/** Providers whose sign-in or chat depends on the client identity upstream sends, so they keep upstream's User-Agent. */
const upstreamIdentity: ReadonlySet<string> = new Set(["github-copilot"])

/** Whether this provider keeps upstream's `User-Agent` even under Molly. */
export const keepsUpstreamIdentity = (providerID: string) => active() && upstreamIdentity.has(providerID)

export interface RequestInput {
  readonly providerID: string
  readonly session: { readonly id: string; readonly parentID?: string; readonly projectID: string }
  /** The session that groups requests for cache routing: the parent's, the fork source's or the session's own. */
  readonly affinity: string
  readonly clientName: string
  readonly useragent: string
}

/**
 * The HTTP headers of a session's model request. Upstream sends the whole set to every provider, with
 * `x-opencode-project` (a hash of the repository's origin remote). For Molly: no project header ever, session headers
 * only where the provider reads them, and a Molly user agent.
 */
export function requestHeaders(input: RequestInput): Record<string, string> {
  const parent = input.session.parentID
  if (!active())
    return {
      "x-opencode-session-id": input.session.id,
      ...(parent ? { "x-opencode-parent-session-id": parent } : {}),
      "x-session-affinity": input.affinity,
      "X-Session-Id": input.affinity,
      ...(parent ? { "x-parent-session-id": parent } : {}),
      "User-Agent": input.useragent,
      "x-opencode-project": input.session.projectID,
      "x-opencode-session": input.affinity,
      "x-opencode-client": input.clientName,
    }
  if (gateways.has(input.providerID))
    return {
      "x-opencode-session-id": input.session.id,
      ...(parent ? { "x-opencode-parent-session-id": parent } : {}),
      "x-session-affinity": input.affinity,
      "X-Session-Id": input.affinity,
      ...(parent ? { "x-parent-session-id": parent } : {}),
      "User-Agent": input.useragent,
      "x-opencode-session": input.affinity,
      "x-opencode-client": input.clientName,
    }
  if (inProcess.has(input.providerID))
    return {
      "x-opencode-session-id": input.session.id,
      ...(parent ? { "x-opencode-parent-session-id": parent } : {}),
      "User-Agent": input.useragent,
    }
  return {
    ...(cacheHeader.has(input.providerID) ? { "x-session-affinity": input.affinity } : {}),
    "User-Agent": input.useragent,
  }
}

/** Headers a one-shot `generate` call (no session) sends. Upstream's gateways want a session id even then; others do not. */
export function generateHeaders(providerID: string, sessionID: string): Record<string, string> {
  if (!active() || gateways.has(providerID)) return { "x-opencode-session": sessionID }
  return {}
}
