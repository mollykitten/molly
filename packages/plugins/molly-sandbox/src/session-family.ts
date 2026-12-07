import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { canonical, mollyHome } from "./paths"

// What the server records about a sub-session when it starts one: which session started it, and the places it must keep out
// of whatever its permission mode. It lives in `$MOLLY_HOME/sandbox/family/<sessionID>.json`, next to the binding and the mode
// file, in the directory the sandbox write-protects from inside. It is never read from session metadata, which a session can
// rewrite: a session must not be able to name another parent, or lose the places it keeps out of.
//
// `keepOut` is the parent's own folders (its directory, its environment's extra folders, its linked repositories). A
// sub-session with worktrees of its own writes in those and nowhere else; the sandbox denies writes to them in every mode,
// the escape profile of Bypass and Auto included, and the file tools refuse them in every mode.

const MAX_PATHS = 64

const MAX_BYTES = 64 * 1024

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export const sessionFamilyFile = (data: string, sessionID: string): string | undefined =>
  SESSION_ID.test(sessionID) ? path.join(data, "sandbox", "family", `${sessionID}.json`) : undefined

export interface Family {
  /** The session that started this one; `undefined` when the record is damaged. */
  readonly parent: string | undefined
  /** Absolute real paths this session may not write, in any mode. */
  readonly keepOut: readonly string[]
  /**
   * The record exists but cannot be read (a truncated or rewritten file, one with too many paths). A session that was recorded
   * as a sub-session is not let go because its record broke: the sandbox keeps it in Manual mode and closes every place but its
   * own folders.
   */
  readonly damaged: boolean
}

type Input = { sessionID: string; env?: Record<string, string | undefined>; home?: string }

const DAMAGED: Family = { parent: undefined, keepOut: [], damaged: true }

/**
 * The family of a session. `undefined`: there is no record (a session that is nobody's recorded sub-session). A record that is
 * there but cannot be read is a damaged family, never "no record".
 */
export function readSessionFamily(input: Input): Family | undefined {
  const file = sessionFamilyFile(mollyHome(input.env ?? process.env, input.home ?? os.homedir()), input.sessionID)
  if (!file) return undefined

  try {
    if (!existsSync(file)) return undefined
    if (statSync(file).size > MAX_BYTES) return DAMAGED
    const value: unknown = JSON.parse(readFileSync(file, "utf8"))
    if (typeof value !== "object" || value === null) return DAMAGED
    const { parent, keepOut } = value as { parent?: unknown; keepOut?: unknown }
    if (typeof parent !== "string" || !SESSION_ID.test(parent)) return DAMAGED
    if (!Array.isArray(keepOut) || keepOut.length > MAX_PATHS) return DAMAGED
    if (!keepOut.every((item) => typeof item === "string" && path.isAbsolute(item))) return DAMAGED

    return { parent, keepOut: keepOut.map((item: string) => canonical(item)), damaged: false }
  } catch {
    return DAMAGED
  }
}

/**
 * Records the family of a session, once: a second call for the same session changes nothing, so a call for the id of a session
 * that exists can never take places out of its `keepOut`. Throws for a name that is not a session id.
 */
export function writeSessionFamily(input: Input & { parent: string; keepOut: readonly string[] }): void {
  const file = sessionFamilyFile(mollyHome(input.env ?? process.env, input.home ?? os.homedir()), input.sessionID)
  if (!file) throw new Error(`"${input.sessionID}" is not a session id`)
  if (!SESSION_ID.test(input.parent)) throw new Error(`"${input.parent}" is not a session id`)
  if (existsSync(file)) return

  const keepOut = [...new Set(input.keepOut.filter((item) => path.isAbsolute(item)).map(canonical))]
  // Cutting the list would leave places of the parent open: a start that has more than this is refused.
  if (keepOut.length > MAX_PATHS) throw new Error(`a sub-session keeps out of at most ${MAX_PATHS} folders of its parent; this one has ${keepOut.length}`)
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  writeFileSync(temp, `${JSON.stringify({ version: 1, parent: input.parent, keepOut }, null, 2)}\n`, { mode: 0o600 })
  renameSync(temp, file)
}

/** Takes a session's family away (the session was deleted). Never fails for a file that is not there. */
export function removeSessionFamily(input: Input): void {
  const file = sessionFamilyFile(mollyHome(input.env ?? process.env, input.home ?? os.homedir()), input.sessionID)
  if (file) rmSync(file, { force: true })
}
