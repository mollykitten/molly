export * as ProfileTrust from "./profile-trust.js"

import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"

/**
 * A project's `.molly/profiles.json` is written by whoever wrote the repository, or by an agent working in it. Until the
 * user approves that exact file, only a few harmless numbers from it apply (see `ProfileConfig`). Approval is pinned to
 * the file's fingerprint (its text and what is parsed from it), so any later edit asks again. The store is molly's own: `$MOLLY_HOME/profiles/trust.json`.
 * Only the `/profiles trust <code>` command, run by the user, writes it.
 */

export const FILE = "trust.json"

export type State = "trusted" | "unapproved" | "changed"
export type Projects = Readonly<Record<string, string>>

export const hash = (text: string) => createHash("sha256").update(text).digest("hex")

/**
 * How many characters of the fingerprint `/profiles trust` asks for. A short prefix would let an agent pad the file until
 * its prefix matches a harmless version the user saw; 16 hex characters is 64 bits of work for it. The same length as
 * `/link trust`.
 */
export const CODE_LENGTH = 16

/** The start of the fingerprint: what `/profiles status` shows and `/profiles trust` must be given back. */
export const code = (digest: string) => digest.slice(0, CODE_LENGTH)

/** Whether a code the user typed is long enough and is the start of this fingerprint. */
export const matches = (given: string | undefined, digest: string) =>
  given !== undefined && given.length >= CODE_LENGTH && digest.startsWith(given.toLowerCase())

/**
 * What an approval is pinned to: the text of the file and what the parser makes of it, so a build that reads the same
 * text differently asks again instead of applying something the user never saw.
 */
export const fingerprint = (text: string, parsed: unknown) => hash(`${text}\u0000${JSON.stringify(parsed)}`)

export function parse(text: string | undefined): Projects {
  if (text === undefined) return {}
  try {
    const json = JSON.parse(text) as { projects?: unknown }
    const projects = json.projects
    if (typeof projects !== "object" || projects === null || Array.isArray(projects)) return {}
    return Object.fromEntries(Object.entries(projects).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
  } catch {
    return {}
  }
}

export function state(projects: Projects, directory: string, digest: string): State {
  const approved = projects[directory]
  if (approved === undefined) return "unapproved"
  return approved === digest ? "trusted" : "changed"
}

/** The project's key in the store: its real path, so a symlink does not make a second entry. */
export function key(directory: string): string {
  try {
    return realpathSync(directory)
  } catch {
    return directory
  }
}

export function read(storeFile: string): Projects {
  try {
    return parse(readFileSync(storeFile, "utf8"))
  } catch {
    return {}
  }
}

export function approve(storeFile: string, directory: string, digest: string) {
  const next = { ...read(storeFile), [key(directory)]: digest }
  mkdirSync(path.dirname(storeFile), { recursive: true })
  const temporary = `${storeFile}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify({ projects: next }, null, 2) + "\n")
  renameSync(temporary, storeFile)
}
