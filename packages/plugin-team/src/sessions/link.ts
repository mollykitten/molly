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

/** Metadata the window sets on a session started in a saved environment: `{ id, name }`. Display only. */
export const ENVIRONMENT_KEY = "molly.environment"
/** Metadata of the worktrees a session made, `[{ directory, branch }]`: the archive dialog offers to remove these. */
export const WORKTREES_KEY = "molly.worktrees"

/** The name of the environment a session was started in, from its metadata value; nothing when it has none. */
export function environmentName(value: unknown): string | undefined {
  const name = isRecord(value) ? value.name : undefined
  return typeof name === "string" && name !== "" ? name.slice(0, 80) : undefined
}

export type Initiation = "user_asked" | "offer" | "own_initiative"
export type Context = "fresh" | "fork"

export interface Pr {
  readonly url: string
  readonly number: number
}

/** One folder of the parent's environment as the sub-session has it. */
export interface EnvironmentFolder {
  /** The parent's folder it stands for. */
  readonly origin: string
  /** Where the sub-session works in it: a worktree of its own, or the origin itself when shared. */
  readonly directory: string
  readonly branch?: string
  readonly own: boolean
}

/**
 * What the sub-session took from the parent's environment, for the window to show. Display only: what the session may
 * write is the binding the server keeps, never this, and a session can rewrite its own metadata.
 */
export interface Environment {
  /** The environment's name, when the parent was started in a saved one. */
  readonly name?: string
  readonly folders: ReadonlyArray<EnvironmentFolder>
  /** Folders of the parent the sub-session did not get, and why. */
  readonly skipped: ReadonlyArray<{ readonly directory: string; readonly reason: string }>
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
  readonly environment?: Environment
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

const decodeEnvironment = (value: unknown): Environment | undefined => {
  if (!isRecord(value) || !Array.isArray(value.folders) || !Array.isArray(value.skipped)) return undefined
  const folders = value.folders.flatMap((item): EnvironmentFolder[] =>
    isRecord(item) && typeof item.origin === "string" && typeof item.directory === "string" && typeof item.own === "boolean"
      ? [{ origin: item.origin, directory: item.directory, own: item.own, ...(typeof item.branch === "string" ? { branch: item.branch } : {}) }]
      : [],
  )
  const skipped = value.skipped.flatMap((item) =>
    isRecord(item) && typeof item.directory === "string" && typeof item.reason === "string" ? [{ directory: item.directory, reason: item.reason }] : [],
  )
  return { ...(typeof value.name === "string" && value.name !== "" ? { name: value.name } : {}), folders, skipped }
}

/** A marker's value as a link, only when it names `sessionID` as its own. */
export function decode(value: unknown, sessionID: string): Link | undefined {
  if (!isRecord(value) || value.sessionID !== sessionID) return undefined
  const { parentID, name, initiation, context, worktree, directory, branch, pr, created } = value
  const environment = decodeEnvironment(value.environment)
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
    ...(environment ? { environment } : {}),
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
