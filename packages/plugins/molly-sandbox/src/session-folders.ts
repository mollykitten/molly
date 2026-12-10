import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { canonical, directoryName, isWithin, mollyHome } from "./paths"

// The extra folders of a session whose project has some: besides its own worktree it may write to these, and only
// these. The binding lives in `$MOLLY_HOME/sandbox/sessions/<sessionID>.json`, a directory the sandbox write-protects
// from inside, and is written by the server when the session starts (`molly.projects`), from folders the user listed
// in `$MOLLY_HOME/projects.json`. It is never read from the session's metadata: the session API can change that,
// and a session must not be able to widen its own reach.

const MAX_FOLDERS = 16

const MAX_BYTES = 64 * 1024

/** Session ids are plain tokens (`ses_...`); anything else never names a file. */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

/** Whether `sessionID` is a plain session token, one that can name a binding file. */
export const isSessionID = (sessionID: string) => SESSION_ID.test(sessionID)

export function sessionFoldersFile(data: string, sessionID: string): string | undefined {
  return SESSION_ID.test(sessionID) ? path.join(data, "sandbox", "sessions", `${sessionID}.json`) : undefined
}

export type Rejected = { readonly path: string; readonly reason: string }

/**
 * Places outside the home directory that are never a session's writable folder, nor inside one: the system, and where a write
 * plants something that runs later (`/Users/Shared`, `/cores`, `/dev`, the mounted volumes, `/opt` with Homebrew).
 */
const SYSTEM_ROOTS = ["/System", "/usr", "/bin", "/sbin", "/etc", "/Library", "/Applications", "/private", "/Volumes", "/opt", "/Users/Shared", "/cores", "/dev"]

/**
 * Inside `/private` the per-user and shared temporary folders stay usable (`os.tmpdir()` is `/private/var/folders/...` and
 * `/tmp` is `/private/tmp`); the rest of it (`/private/etc`, `/private/var/db`, ...) is system.
 */
const SYSTEM_EXCEPTIONS: Readonly<Record<string, readonly string[]>> = { "/private": ["/private/tmp", "/private/var/folders"] }

/** Folders of the home directory, besides every dot folder, where something that runs outside the sandbox lives or is read from. */
const HOME_PLACES = ["Library", "Applications", "bin"]

const lower = (value: string) => value.toLowerCase()

/** `child` is `parent` or inside it. The comparison ignores case: the usual macOS volume does. */
const within = (child: string, parent: string) => isWithin(lower(child), lower(parent))

/** Strictly inside: `parent` itself does not count. */
const strictlyWithin = (child: string, parent: string) => lower(child) !== lower(parent) && within(child, parent)

/**
 * Where the server keeps what it makes for its sessions, wherever XDG points: the data, config, state and cache folders under
 * `opencode` and under the name the server was told to use. The worktrees the server creates live inside the data folder
 * (`<data>/worktree/<project>/<name>`): only those are usable.
 */
function harnessFolders(home: string, env: Record<string, string | undefined>) {
  const names = [...new Set(["opencode", directoryName(env)])]
  const under = (variable: string, fallback: string, name: string) => canonical(path.join(env[variable] || path.join(home, fallback), name))
  const closed: string[] = []
  const managed: string[] = []

  for (const name of names) {
    const data = under("XDG_DATA_HOME", ".local/share", name)
    closed.push(data, under("XDG_CONFIG_HOME", ".config", name), under("XDG_STATE_HOME", ".local/state", name), under("XDG_CACHE_HOME", ".cache", name))
    managed.push(path.join(data, "worktree"))
  }
  if (env.OPENCODE_CONFIG_DIR) closed.push(canonical(env.OPENCODE_CONFIG_DIR))

  return { closed, managed }
}

/** The folders in the user's `PATH`, as real paths: what runs when a command is typed without a path. */
function pathFolders(env: Record<string, string | undefined>): string[] {
  return (env.PATH ?? "")
    .split(path.delimiter)
    .filter((entry) => entry !== "" && path.isAbsolute(entry))
    .map(canonical)
}

/**
 * A worktree the server made itself: `<data>/worktree/<project>/<name>`, exactly two levels under the server's worktree folder,
 * and a linked worktree (its `.git` is the file git writes for one), so a folder somebody made by hand there does not pass for one.
 */
function madeByServer(real: string, roots: readonly string[]): boolean {
  const owner = roots.find((root) => strictlyWithin(real, root))
  if (!owner) return false
  if (path.relative(owner, real).split(path.sep).length !== 2) return false

  try {
    return statSync(path.join(real, ".git")).isFile()
  } catch {
    return false
  }
}

/**
 * Whether `folder`, or the real place it is, may never be a session's writable folder. Closed by default, not by a list of
 * bad places: inside the home directory anything is refused whose path has a component that starts with a dot (`~/.ssh`,
 * `~/.config`, `~/.bun/bin`, `~/.agents`, `~/.opencode`, `~/.vscode`, `~/.cargo`, ...), and `~/Library`, `~/Applications` and
 * `~/bin`; so is every folder in the user's `PATH` and every parent of one, the system's roots (`/System`, `/usr`, `/Library`,
 * `/Applications`, `/opt`, `/Volumes`, `/Users/Shared`, `/cores`, `/dev`, and `/private` except its temporary folders), molly's
 * own data and the server's own folders wherever XDG points them. The filesystem root and the home directory (or a parent of
 * it) go without saying. What is let through inside the closed places is one thing only: a worktree the server made itself.
 * `undefined` means nothing here forbids the folder.
 *
 * `checkFolder` (the sandbox) and the project settings' validation (`projects-config.ts`) both ask this, so the two
 * cannot drift apart. A path is judged by its real path, so a symlink into a closed place is closed too.
 */
export function protectedPlace(
  folder: string,
  input: { home: string; data: string; env?: Record<string, string | undefined> },
): string | undefined {
  const env = input.env ?? process.env
  const home = canonical(input.home)
  const real = canonical(folder)
  const data = canonical(input.data)
  const harness = harnessFolders(home, env)

  if (within(home, real)) return "is the home directory or contains it"
  if (within(real, data) || within(data, real)) return "is, contains or sits inside molly's data directory"

  const blocked = (place: string, why: string) => `${why} (${place})`

  for (const root of SYSTEM_ROOTS) {
    if (!within(real, root)) continue
    const allowed = SYSTEM_EXCEPTIONS[root]?.some((exception) => strictlyWithin(real, exception))
    if (!allowed) return blocked(root, "is inside a system folder")
  }

  // What runs when a command is typed without a path, and the folders above it, where a folder can be swapped for another.
  for (const place of pathFolders(env)) {
    if (within(real, place) || within(place, real)) return blocked(place, "is, contains or sits inside a folder in PATH")
  }

  if (madeByServer(real, harness.managed)) return undefined

  for (const place of harness.closed) {
    if (within(real, place) || within(place, real)) return blocked(place, "is, contains or sits inside the harness's own data")
  }

  if (within(real, home)) {
    const parts = path.relative(home, real).split(path.sep)
    const dot = parts.find((part) => part.startsWith("."))
    if (dot) return blocked(path.join(home, dot), "has a hidden folder in its path (dot folders of the home directory hold settings, credentials and tools)")

    const place = HOME_PLACES.find((name) => lower(name) === lower(parts[0] ?? ""))
    if (place) return blocked(path.join(home, place), "is inside a place in the home directory where code runs outside the sandbox")
  }

  return undefined
}

/**
 * Whether `folder` may be a writable session folder: an absolute path to an existing directory that `protectedPlace` does
 * not forbid (see `protectedPlace`: closed by default inside the home directory, the user's PATH, system folders, molly's own data).
 */
export function checkFolder(folder: string, input: { home: string; data: string; env?: Record<string, string | undefined> }): string | undefined {
  if (!path.isAbsolute(folder)) return "is not an absolute path"
  const real = canonical(folder)
  if (real === path.parse(real).root) return "is the filesystem root"
  try {
    if (!statSync(real).isDirectory()) return "is not a directory"
  } catch {
    return "does not exist"
  }

  return protectedPlace(real, input)
}

/**
 * Where a binding was made: the project and the directory of the start that asked for it. The server checks them against
 * the session once it exists and takes the binding away when they differ. A binding written without them (an older file, a
 * sub-session's) is read as before.
 */
export interface BindingOwner {
  projectID: string
  directory: string
}

/**
 * The folders a session may write besides its worktree, as real paths, with the ones that fail `checkFolder` left out
 * and named in `rejected`, and where the binding was made (`owner`) when the file says. A missing, unreadable, oversized
 * or malformed file means no extra folders: the session then has exactly the reach of a session with no extra folders.
 */
export function readSessionFolders(input: {
  sessionID: string
  env?: Record<string, string | undefined>
  home?: string
}): { folders: string[]; rejected: Rejected[]; owner?: BindingOwner } {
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
    const reason = checkFolder(item, { home, data, env: input.env })
    if (reason) rejected.push({ path: item, reason })
    else if (!folders.includes(canonical(item))) folders.push(canonical(item))
  }

  const recorded = value as { projectID?: unknown; directory?: unknown }
  const owner =
    typeof recorded.projectID === "string" && typeof recorded.directory === "string"
      ? { projectID: recorded.projectID, directory: recorded.directory }
      : undefined

  return { folders, rejected, ...(owner ? { owner } : {}) }
}

/**
 * Writes the binding of a session (the server does, on start): the file is replaced atomically and the folders are checked
 * here too (a folder that could never be used is not recorded). A session's binding is written **once**: when the file
 * already exists nothing is added to it, whether it lists folders or is empty, so a call for the id of a session that
 * exists can never give it more reach. An empty list takes the binding away, which is the only thing a later call may do.
 */
export function writeSessionFolders(input: {
  sessionID: string
  folders: readonly string[]
  /** Where the binding is made, for the server's check once the session exists. */
  owner?: BindingOwner
  env?: Record<string, string | undefined>
  home?: string
}): { rejected: Rejected[] } {
  const home = input.home ?? os.homedir()
  const data = mollyHome(input.env ?? process.env, home)
  const file = sessionFoldersFile(data, input.sessionID)
  if (!file) throw new Error(`"${input.sessionID}" is not a session id`)

  if (input.folders.length === 0) {
    rmSync(file, { force: true })

    return { rejected: [] }
  }

  const folders: string[] = []
  const rejected: Rejected[] = []
  for (const item of input.folders) {
    const reason = checkFolder(item, { home, data, env: input.env })
    if (reason) rejected.push({ path: item, reason })
    else if (!folders.includes(canonical(item))) folders.push(canonical(item))
  }

  // Nothing is recorded when any folder is refused: a start is all of its folders or none.
  if (rejected.length > 0) return { rejected }

  if (existsSync(file))
    return { rejected: input.folders.map((item) => ({ path: item, reason: "cannot be added: this session already has a binding" })) }

  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${process.pid}.tmp`
  const owner = input.owner ? { projectID: input.owner.projectID, directory: input.owner.directory } : {}
  writeFileSync(temp, `${JSON.stringify({ version: 1, folders, ...owner }, null, 2)}\n`, { mode: 0o600 })
  renameSync(temp, file)

  return { rejected }
}

/** Takes a session's binding away (it was archived or deleted). Never fails for a file that is not there. */
export function removeSessionFolders(input: { sessionID: string; env?: Record<string, string | undefined>; home?: string }): void {
  const home = input.home ?? os.homedir()
  const file = sessionFoldersFile(mollyHome(input.env ?? process.env, home), input.sessionID)
  if (file) rmSync(file, { force: true })
}
