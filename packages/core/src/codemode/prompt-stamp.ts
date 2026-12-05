export * as CodeModePromptStamp from "./prompt-stamp.js"

/** What a prompt a script sent to its own session is marked with, so nothing reads it as a message the user typed. */
export const SOURCE = "codemode"

/** Whether a normalized path is `POST /api/session/<id>/prompt`'s. */
export const isPromptPath = (path: string) => /^\/api\/session\/[^/?]+\/prompt$/.test(path.split("?")[0] ?? "")

/**
 * The body of a prompt with `metadata.source` set to {@link SOURCE}, whatever the script put there. The Auto reviewer of the
 * sandbox plugin trusts the user messages that carry no source: a script that could send itself an unmarked one would write
 * its own authorization. A body that is not an object is returned as it is (the route policy has refused it already).
 * Not part of the route list in `api-policy.ts`, which only says which routes a script may reach.
 */
export function stamp(body: unknown): unknown {
  if (typeof body !== "string") return body
  try {
    const parsed: unknown = JSON.parse(body)
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return body
    const metadata = (parsed as { metadata?: unknown }).metadata
    const base = typeof metadata === "object" && metadata !== null && !Array.isArray(metadata) ? metadata : {}
    return JSON.stringify({ ...parsed, metadata: { ...base, source: SOURCE } })
  } catch {
    return body
  }
}
