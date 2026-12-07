import os from "node:os"
import path from "node:path"
import { canonical, isWithin } from "./paths"
import { quote } from "./profile"
import { readSessionFamily } from "./session-family"
import { readSessionFolders } from "./session-folders"

// The file tools (`edit`, `write`, `patch`) run in the server's process, outside any profile, and judge a path by its text. For a
// sub-session that is a hint: a link swapped in between the check and the write sends the write into its parent's folder. This is
// the boundary that does not depend on the check: the server writes for such a session through a helper that runs under this
// profile, so the kernel decides at the moment of the write, by the real path, whatever the check saw.
//
// The profile is the same closing as the shell's (`engine.ts`, `keepOutFor`): the folders the session keeps out of are denied whole,
// its own folders inside them are opened again. Everything else is as it was (`allow default`): where an ordinary session may write
// is still the business of the permission layer.

export const TMP_DIRS =["/tmp", "/private/tmp", "/var/tmp", "/private/var/tmp"]

export interface FileBoundary {
  /** Folders closed to writes. */
  readonly keepOut: readonly string[]
  /** The session's own folders inside a closed one, opened again. */
  readonly keepIn: readonly string[]
  /** The sandbox profile that closes them (`sandbox-exec -p`). */
  readonly profile: string
}

/**
 * The boundary of a session's file tools, or `undefined` for a session that has none: not a recorded sub-session, or one that keeps
 * out of nothing (it shares its parent's folders). A family record that cannot be read closes everything but the session's own
 * folders and the temp folders, as the shell's profile does.
 */
export function fileBoundary(input: {
  sessionID: string
  /** The session's own directory. */
  root: string
  env?: Record<string, string | undefined>
  home?: string
}): FileBoundary | undefined {
  const env = input.env ?? process.env
  const home = input.home ?? os.homedir()
  const family = readSessionFamily({ sessionID: input.sessionID, env, home })
  if (!family) return undefined
  const keepOut = family.damaged ? [path.parse(canonical(input.root)).root] : [...family.keepOut]
  if (keepOut.length === 0) return undefined
  const roots = [canonical(input.root), ...readSessionFolders({ sessionID: input.sessionID, env, home }).folders]
  const keepIn = roots.filter((item) => keepOut.some((dir) => dir !== item && isWithin(item, dir)))
  if (family.damaged) keepIn.push(...new Set([...TMP_DIRS, os.tmpdir()].map(canonical)))
  const subpaths = (items: readonly string[]) => [...new Set(items.map(canonical))].map((item) => `(subpath ${quote(item)})`).join(" ")
  const lines = ["(version 1)", "(allow default)", `(deny file-write* ${subpaths(keepOut)})`]
  if (keepIn.length > 0) lines.push(`(allow file-write* ${subpaths(keepIn)})`)
  return { keepOut, keepIn, profile: lines.join("\n") + "\n" }
}
