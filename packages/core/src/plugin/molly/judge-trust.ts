export * as JudgeTrust from "./judge-trust.js"

import { Option, Schema } from "effect"

/** The profiles the user approved, as `{ "<project directory>": "<sha256 of .molly/verify.json>" }`. */
export const FILE = "trust.json"

const Store = Schema.Struct({ projects: Schema.Record(Schema.String, Schema.String) })
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Store))

export type Projects = Readonly<Record<string, string>>

export function parse(text: string | undefined): Projects {
  if (text === undefined) return {}
  return Option.getOrUndefined(decode(text))?.projects ?? {}
}

export function render(projects: Projects): string {
  return JSON.stringify({ projects }, null, 2) + "\n"
}

export type State = "trusted" | "unapproved" | "changed"

/**
 * A repository's profile is untrusted until the user approves it, and approval is pinned to the profile's content:
 * any edit, by anyone, asks again. Nothing here approves a profile. The store has two writers, both through
 * `JudgeProfile.trust`: the user's `/judge trust`, and the settings window's Trust button (the `trustProfile` RPC),
 * which must send the hash of the profile it showed and is refused when the file no longer has that hash.
 */
export function state(projects: Projects, directory: string, hash: string): State {
  const approved = projects[directory]
  if (approved === undefined) return "unapproved"
  return approved === hash ? "trusted" : "changed"
}

export function approve(projects: Projects, directory: string, hash: string): Projects {
  return { ...projects, [directory]: hash }
}

/** Drops a project's approval, for when its file is deleted. */
export function forget(projects: Projects, directory: string): Projects {
  return Object.fromEntries(Object.entries(projects).filter(([key]) => key !== directory))
}
