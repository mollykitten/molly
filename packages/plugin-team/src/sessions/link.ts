export * as SubsessionLink from "./link.js"

/**
 * The link between a parent session and a sub-session it started. A sub-session is an ordinary root session (so it has
 * its own location, worktree, permissions, approvals and execution); the link is a marker in its durable `metadata`
 * and, as the authority for what a tool may touch, a record in the plugin's storage.
 *
 * The marker holds the sub-session's own id. Children and forks inherit their parent's metadata, so a subagent that a
 * sub-session spawns carries a marker naming another session and is never mistaken for a sub-session.
 */

export const KEY = "molly.subsession"

export type Initiation = "user_asked" | "offer" | "own_initiative"
export type Context = "fresh" | "fork"

export interface Pr {
  readonly url: string
  readonly number: number
}

export interface Link {
  /** The sub-session itself. */
  readonly sessionID: string
  readonly parentID: string
  /** The short handle the parent addresses it by. */
  readonly name: string
  readonly initiation: Initiation
  readonly context: Context
  /** Whether it got a worktree and a branch of its own, or shares the parent's folder. */
  readonly worktree: boolean
  readonly directory: string
  readonly branch?: string
  readonly pr?: Pr
  readonly created: number
}

export const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/

/** A handle from free text: lower case, words joined by hyphens, at most 32 characters. */
export function handle(input: string, fallback = "session"): string {
  const text = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "")
  return text.length > 0 ? text : fallback
}

/** A handle not yet taken: `name`, then `name-2`, `name-3`, ... */
export function unique(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name
  for (let n = 2; ; n++) {
    const suffix = `-${n}`
    const candidate = `${name.slice(0, 32 - suffix.length)}${suffix}`
    if (!taken.has(candidate)) return candidate
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isInitiation = (value: unknown): value is Initiation =>
  value === "user_asked" || value === "offer" || value === "own_initiative"

/** The link a session's metadata carries for that session, or undefined for any other session. */
export function read(session: { readonly id: string; readonly metadata?: Record<string, unknown> }): Link | undefined {
  return decode(session.metadata?.[KEY], session.id)
}

/** A marker's value as a link, only when it names `sessionID` as its own. */
export function decode(value: unknown, sessionID: string): Link | undefined {
  if (!isRecord(value) || value.sessionID !== sessionID) return undefined
  const { parentID, name, initiation, context, worktree, directory, branch, pr, created } = value
  if (typeof parentID !== "string" || typeof name !== "string" || typeof directory !== "string") return undefined
  if (!isInitiation(initiation) || (context !== "fresh" && context !== "fork")) return undefined
  if (typeof worktree !== "boolean" || typeof created !== "number") return undefined
  const found =
    isRecord(pr) && typeof pr.url === "string" && typeof pr.number === "number"
      ? { url: pr.url, number: pr.number }
      : undefined
  return {
    sessionID,
    parentID,
    name,
    initiation,
    context,
    worktree,
    directory,
    ...(typeof branch === "string" ? { branch } : {}),
    ...(found ? { pr: found } : {}),
    created,
  }
}

/** The metadata of a sub-session: `existing` with the marker set to `link`. */
export function mark(existing: Record<string, unknown> | undefined, link: Link): Record<string, unknown> {
  return { ...existing, [KEY]: link }
}

/** Storage key of a link record: `<parent>` first, so one scan lists a parent's sub-sessions. */
export const recordKey = (parentID: string, sessionID: string) => `link:${parentID}:${sessionID}`
export const recordPrefix = (parentID: string) => `link:${parentID}:`
/** Storage key that finds a sub-session's parent without scanning. */
export const parentKey = (sessionID: string) => `parent:${sessionID}`
