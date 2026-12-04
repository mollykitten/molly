import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { canonical, isWithin, mollyHome } from "./paths"

// The extra folders of a session that runs in an environment: besides its own worktree it may write to these, and only
// these. The binding lives in `$MOLLY_HOME/sandbox/sessions/<sessionID>.json`, a directory the sandbox write-protects
// from inside, and is written by the server when the session starts (`molly.environments`), from folders the user listed
// in `$MOLLY_HOME/environments.json`. It is never read from the session's metadata: the session API can change that,
// and a session must not be able to widen its own reach.

const MAX_FOLDERS = 16

const MAX_BYTES = 64 * 1024

/** Session ids are plain tokens (`ses_...`); anything else never names a file. */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export function sessionFoldersFile(data: string, sessionID: string): string | undefined {
  return SESSION_ID.test(sessionID) ? path.join(data, "sandbox", "sessions", `${sessionID}.json`) : undefined
}

export type Rejected = { readonly path: string; readonly reason: string }

/**
 * Whether `folder` may be a writable session folder: an absolute path to an existing directory that is neither the
 * filesystem root, the home directory or a parent of it, nor anything inside molly's own data directory (settings,
 * approvals, caps, the sandbox itself) or a parent of it.
 */
export function checkFolder(folder: string, input: { home: string; data: string }): string | undefined {
  if (!path.isAbsolute(folder)) return "is not an absolute path"
  const real = canonical(folder)
  if (real === path.parse(real).root) return "is the filesystem root"
  try {
    if (!statSync(real).isDirectory()) return "is not a directory"
  } catch {
    return "does not exist"
  }
  const home = canonical(input.home)
  const data = canonical(input.data)
  if (isWithin(home, real)) return "is the home directory or contains it"
  if (isWithin(real, data) || isWithin(data, real)) return "is, contains or sits inside molly's data directory"

  return undefined
}

/**
 * The folders a session may write besides its worktree, as real paths, with the ones that fail `checkFolder` left out
 * and named in `rejected`. A missing, unreadable, oversized or malformed file means no extra folders: the session then
 * has exactly the reach of a session outside an environment.
 */
export function readSessionFolders(input: {
  sessionID: string
  env?: Record<string, string | undefined>
  home?: string
}): { folders: string[]; rejected: Rejected[] } {
  const home = input.home ?? os.homedir()
  const data = mollyHome(input.env ?? process.env, home)
  const file = sessionFoldersFile(data, input.sessionID)
  const none = { folders: [] as string[], rejected: [] as Rejected[] }
  if (!file) return none

  let text: string
  try {
    if (statSync(file).size > MAX_BYTES) return none
    text = readFileSync(file, "utf8")
  } catch {
    return none
  }

  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return none
  }

  const listed = typeof value === "object" && value !== null ? (value as { folders?: unknown }).folders : undefined
  if (!Array.isArray(listed)) return none

  const folders: string[] = []
  const rejected: Rejected[] = []
  for (const item of listed.slice(0, MAX_FOLDERS)) {
    if (typeof item !== "string") continue
    const reason = checkFolder(item, { home, data })
    if (reason) rejected.push({ path: item, reason })
    else if (!folders.includes(canonical(item))) folders.push(canonical(item))
  }

  return { folders, rejected }
}

/**
 * Writes the binding of a session (the server does, on start): the file is replaced atomically, the folders are checked
 * here too (a folder that could never be used is not recorded), and an existing binding is never widened.
 */
export function writeSessionFolders(input: {
  sessionID: string
  folders: readonly string[]
  env?: Record<string, string | undefined>
  home?: string
}): { rejected: Rejected[] } {
  const home = input.home ?? os.homedir()
  const data = mollyHome(input.env ?? process.env, home)
  const file = sessionFoldersFile(data, input.sessionID)
  if (!file) throw new Error(`"${input.sessionID}" is not a session id`)

  const folders: string[] = []
  const rejected: Rejected[] = []
  for (const item of input.folders) {
    const reason = checkFolder(item, { home, data })
    if (reason) rejected.push({ path: item, reason })
    else if (!folders.includes(canonical(item))) folders.push(canonical(item))
  }

  // A session's binding is set once. A later call may only narrow it (an undo, an empty list): a bind for the id of a
  // session that already has folders can never reach a folder that session did not already have.
  const before = readSessionFolders({ sessionID: input.sessionID, env: input.env, home }).folders
  const widened = folders.filter((folder) => !before.includes(folder))
  if (before.length > 0 && widened.length > 0)
    return { rejected: widened.map((item) => ({ path: item, reason: "is not one of the folders this session is already bound to" })) }

  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify({ version: 1, folders }, null, 2)}\n`, { mode: 0o600 })
  renameSync(temp, file)

  return { rejected }
}
