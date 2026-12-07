import {
  cpSync,
  existsSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import path from "node:path"
import type { MollyChannel } from "../shared/molly-identity"

// Molly's bundle id was `ai.molly.desktop` (`.beta`, `.dev`) and is now `software.kitten.molly`. Electron keeps its user
// data in `appData/<bundle id>`, so the first start under the new id would find an empty directory: no window state,
// drafts, browser pane sign-ins or settings store. This copies the old channel's directory over once, before Electron or
// Chromium touch the new one. The old directory is left as it is, so going back to an older build still works.
//
// The server's own data (`~/.local/share/molly` and its neighbours) follows `directoryName`, not the bundle id, and is
// not involved. No `electron` import here, so the tests run in plain Bun; `lifecycle/configure.ts` calls it.

/** The bundle ids before the move to `software.kitten.molly`. Frozen: they do not follow `MOLLY_IDENTITY`. */
const LEGACY_APP_IDS: Record<MollyChannel, string> = {
  local: "ai.molly.desktop.dev",
  dev: "ai.molly.desktop.dev",
  beta: "ai.molly.desktop.beta",
  prod: "ai.molly.desktop",
}

export function legacyAppId(channel: MollyChannel) {
  return LEGACY_APP_IDS[channel]
}

/** Written into the new directory after a copy. Its presence means the migration has run; nothing reads it otherwise. */
export const MIGRATION_MARKER = "molly-user-data-migration.json"

// Chromium's and Electron's caches and locks, at any depth (the browser pane's `Partitions/<name>` has its own). Each one
// is rebuilt on demand. `Singleton*` are the single-instance lock, socket and cookie of the old app on macOS and Linux,
// `lockfile` the same lock on Windows (held open by a running build, so copying it fails with EBUSY); none of them move.
const SKIPPED_NAMES = new Set([
  "Cache",
  "Code Cache",
  "GPUCache",
  "GPUPersistentCache",
  "DawnCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GraphiteDawnCache",
  "ShaderCache",
  "GrShaderCache",
  "Crashpad",
  "compile-cache",
  "lockfile",
])

// Only at the top of the user data directory, where the app keeps them: `cli` is the staged copy of the bundled CLI
// (`service/desktop-cli.ts`), a few hundred megabytes, staged again on start; `logs` are per-launch diagnostics, which
// stay with the old directory. A `logs` or `cli` deeper down belongs to someone's data and is copied.
const SKIPPED_AT_ROOT = new Set(["cli", "logs"])

const SKIPPED_PREFIXES = ["Singleton"]

// Finder may drop one into any directory it shows; it does not make a directory worth keeping.
const IGNORED_WHEN_EMPTY = new Set([".DS_Store"])

/** Whether the entry `name` is left behind; `atRoot` when it sits directly in the user data directory. */
export function isSkippedEntry(name: string, atRoot: boolean) {
  if (atRoot && SKIPPED_AT_ROOT.has(name)) return true

  return SKIPPED_NAMES.has(name) || SKIPPED_PREFIXES.some((prefix) => name.startsWith(prefix))
}

export type CopyTree = (from: string, to: string, filter: (source: string) => boolean) => void

const copyTree: CopyTree = (from, to, filter) =>
  cpSync(from, to, { recursive: true, filter, verbatimSymlinks: true, preserveTimestamps: true, errorOnExist: true })

export type MigrationResult =
  | {
      readonly status: "copied"
      readonly from: string
      readonly to: string
      readonly skipped: readonly string[]
      /**
       * The old build held its single-instance lock during the copy, so a database it was writing may be a step behind.
       * A different bundle id takes a different lock, so the two can run at once; this is only reported, not prevented.
       */
      readonly legacyRunning: boolean
    }
  | {
      readonly status: "skipped"
      readonly reason: "marker" | "not-empty" | "no-legacy"
      readonly from: string
      readonly to: string
    }
  | { readonly status: "failed"; readonly from: string; readonly to: string; readonly error: string }

export interface MigrationInput {
  /** The old user data directory, `appData/ai.molly.desktop[.beta|.dev]`. */
  readonly from: string
  /** The new one, `appData/software.kitten.molly[.beta|.dev]`. */
  readonly to: string
  /** Replaceable for tests. */
  readonly copy?: CopyTree
  readonly now?: () => Date
  readonly pid?: number
}

/**
 * Copies `from` into `to` when `to` is missing or empty and `from` is a directory. Never throws and never touches `from`.
 * The copy goes to a sibling directory first and is renamed into place at the end, so a crash halfway leaves no
 * half-filled `to` that would look like a finished migration. On failure `to` is left missing and the app starts empty.
 */
export function migrateUserData(input: MigrationInput): MigrationResult {
  const { from, to } = input
  const pid = input.pid ?? process.pid

  removeStaleStaging(to, pid)

  try {
    if (existsSync(path.join(to, MIGRATION_MARKER))) return { status: "skipped", reason: "marker", from, to }

    if (!isEmptyOrMissing(to)) return { status: "skipped", reason: "not-empty", from, to }

    if (!isDirectory(from)) return { status: "skipped", reason: "no-legacy", from, to }
  } catch (thrown) {
    return { status: "failed", from, to, error: describe(thrown instanceof Error ? thrown : new Error(String(thrown))) }
  }

  const staging = `${to}${STAGING_INFIX}${pid}`
  const skipped: string[] = []
  const legacyRunning = holdsLock(from)

  try {
    rmSync(staging, { recursive: true, force: true })

    const filter = (source: string) => {
      if (source === from) return true

      if (!isSkippedEntry(path.basename(source), path.dirname(source) === from)) return true
      skipped.push(path.relative(from, source))

      return false
    }

    ;(input.copy ?? copyTree)(from, staging, filter)

    const marker = { from, copiedAt: (input.now?.() ?? new Date()).toISOString(), skipped }
    writeFileSync(path.join(staging, MIGRATION_MARKER), JSON.stringify(marker, null, 2) + "\n")

    // Only an empty directory (or one holding nothing but `.DS_Store`) is replaced; `isEmptyOrMissing` checked above.
    if (existsSync(to)) {
      if (!isEmptyOrMissing(to)) {
        rmSync(staging, { recursive: true, force: true })

        return { status: "skipped", reason: "not-empty", from, to }
      }

      // Never a recursive delete of `to`: if another start filled it since the check, rmdir fails with ENOTEMPTY.
      for (const name of IGNORED_WHEN_EMPTY) rmSync(path.join(to, name), { force: true })
      rmdirSync(to)
    }

    renameSync(staging, to)

    return { status: "copied", from, to, skipped, legacyRunning }
  } catch (thrown) {
    const error = thrown instanceof Error ? thrown : new Error(String(thrown))

    try {
      rmSync(staging, { recursive: true, force: true })
    } catch {}

    // Another start of the same build won the race and filled `to` first.
    if (isCode(error, "ENOTEMPTY") || isCode(error, "EEXIST"))
      return { status: "skipped", reason: "not-empty", from, to }

    return { status: "failed", from, to, error: describe(error) }
  }
}

const STAGING_INFIX = ".migrating-"

/**
 * Removes `<to>.migrating-<pid>` directories left by a start that was killed or lost power halfway through a copy: they
 * can hold hundreds of megabytes, and the next start has another pid. A directory whose pid still runs belongs to a
 * start happening right now and is left alone; this start's own pid can only be a leftover from an earlier boot.
 * Best effort: a failure here never stops the migration.
 */
function removeStaleStaging(to: string, pid: number) {
  const prefix = path.basename(to) + STAGING_INFIX

  try {
    for (const name of readdirSync(path.dirname(to))) {
      if (!name.startsWith(prefix)) continue

      const owner = Number(name.slice(prefix.length))

      if (!Number.isInteger(owner) || owner <= 0) continue

      if (owner !== pid && isAlive(owner)) continue
      rmSync(path.join(path.dirname(to), name), { recursive: true, force: true })
    }
  } catch {}
}

function isAlive(pid: number) {
  try {
    process.kill(pid, 0)

    return true
  } catch (thrown) {
    // EPERM: the process exists but belongs to someone else. ESRCH: there is no such process.
    return thrown instanceof Error && isCode(thrown, "EPERM")
  }
}

function isEmptyOrMissing(dir: string) {
  if (!existsSync(dir)) return true

  if (!statSync(dir).isDirectory()) return false

  return readdirSync(dir).every((name) => IGNORED_WHEN_EMPTY.has(name))
}

// Chromium's `SingletonLock` on macOS and Linux is a symlink to `<hostname>-<pid>`; a live pid means the old build runs.
function holdsLock(dir: string) {
  try {
    const pid = Number(/-(\d+)$/.exec(readlinkSync(path.join(dir, "SingletonLock")))?.[1])

    return Number.isInteger(pid) && pid > 0 && isAlive(pid)
  } catch {
    return false
  }
}

function isDirectory(dir: string) {
  return existsSync(dir) && statSync(dir).isDirectory()
}

// Node's fs and process calls throw `Error`s with a `code` (`ENOTEMPTY`, `EPERM`, ...).
function isCode(error: Error, code: string) {
  // SAFETY: `code` is optional on ErrnoException, so an Error without one compares as undefined and returns false.
  return (error as NodeJS.ErrnoException).code === code
}

function describe(error: Error) {
  return error.message
}

/** Key in the settings store once the "could not move your data" notice was shown; it is shown at most once. */
export const FAILURE_NOTICE_SHOWN_KEY = "mollyMigrationFailureNoticeShown"

/** The old directory to point the user to after a failed copy, unless the notice was shown already. */
export function failureNoticeFor(result: MigrationResult | undefined, shown: boolean) {
  if (!result || result.status !== "failed" || shown) return undefined

  return { path: result.from }
}

let last: MigrationResult | undefined

/** Remembers the result until the app's logger is up: the migration runs long before `electron-log` is initialised. */
export function rememberMigration(result: MigrationResult) {
  last = result
}

/** The result of this launch's migration, once; `undefined` when none ran (unpackaged or a test profile). */
export function takeMigration() {
  const result = last
  last = undefined

  return result
}
