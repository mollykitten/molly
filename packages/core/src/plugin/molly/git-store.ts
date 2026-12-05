export * as GitStore from "./git-store.js"

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { MollyGit } from "@opencode/schema/molly-git"
import { Option, Schema } from "effect"

/**
 * Which pull request each session is tied to, kept in one file under `$MOLLY_HOME/git/` that only this plugin writes:
 * the pull request, the person's Auto-fix choice, the last snapshot and what was already announced. Agents never write
 * here (the file is in molly's home, and the plugin's RPC, the only way to change it, is out of an agent's reach). A file
 * that is damaged is read as empty rather than refused, and the next write replaces it.
 */

export const MAX_BINDINGS = 500

/** How many untied pull requests are remembered for a session. */
export const MAX_DISMISSED = 10

export const Entry = Schema.Struct({
  ref: MollyGit.Ref,
  autoFix: Schema.Boolean,
  snapshot: Schema.optionalKey(MollyGit.Snapshot),
  tracked: MollyGit.Tracked,
  error: Schema.optionalKey(Schema.String),
  /** When the entry was made, to drop the oldest first when the file is full. */
  created: Schema.Finite,
})
export type Entry = typeof Entry.Type

export const State = Schema.Struct({
  version: Schema.Literal(1),
  bindings: Schema.Record(Schema.String, Entry),
  /** The pull requests a session was untied from, newest last: an agent's own `gh pr create` does not tie them again. */
  dismissed: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
})
export type State = typeof State.Type

export const empty: State = { version: 1, bindings: {} }

const decode = Schema.decodeUnknownOption(State)

export async function load(file: string): Promise<State> {
  let raw: string

  try {
    raw = await readFile(file, "utf8")
  } catch (error) {
    // No file is an empty list. A file that cannot be read now (too many files open, busy) is not: reading it as empty would
    // let the next write replace the real one, so the call fails and the person's ties stay where they are.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return empty
    throw error
  }

  try {
    const decoded = decode(JSON.parse(raw))

    if (Option.isSome(decoded)) return decoded.value
  } catch {}

  // Damaged: kept beside, not overwritten without a trace, and the list starts again from empty.
  await rename(file, `${file}.damaged-${Date.now()}`).catch(() => undefined)

  return empty
}

export async function save(file: string, state: State): Promise<void> {
  const ids = Object.keys(state.bindings)
  const kept =
    ids.length <= MAX_BINDINGS
      ? state
      : { ...state, bindings: Object.fromEntries(Object.entries(state.bindings).sort((a, b) => b[1].created - a[1].created).slice(0, MAX_BINDINGS)) }
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(kept, null, 2)}\n`, { mode: 0o600 })
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

export const binding = (sessionID: string, entry: Entry): MollyGit.Binding => ({
  sessionID,
  ref: entry.ref,
  ...(entry.snapshot ? { snapshot: entry.snapshot } : {}),
  autoFix: entry.autoFix,
  ...(entry.error ? { error: entry.error } : {}),
})

/** Whether a snapshot says something the window would draw differently (the time of the look does not). */
export const differs = (a: MollyGit.Snapshot | undefined, b: MollyGit.Snapshot | undefined): boolean =>
  JSON.stringify(a && { ...a, fetchedAt: 0 }) !== JSON.stringify(b && { ...b, fetchedAt: 0 })

export const isDismissed = (state: State, sessionID: string, url: string): boolean =>
  Object.hasOwn(state.dismissed ?? {}, sessionID) && (state.dismissed?.[sessionID] ?? []).includes(url)

/** `state` with `url` remembered as untied from the session (`on`), or forgotten (a tie the person made again). */
export function withDismissed(state: State, sessionID: string, url: string, on: boolean): State {
  const current = Object.hasOwn(state.dismissed ?? {}, sessionID) ? (state.dismissed?.[sessionID] ?? []) : []
  const next = on ? [...current.filter((item) => item !== url), url].slice(-MAX_DISMISSED) : current.filter((item) => item !== url)

  return { ...state, dismissed: { ...state.dismissed, [sessionID]: next } }
}
