export * as Links from "./molly-links.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

/**
 * What the window shows about a session's linked repositories. The server owns the files (`.molly/links.json` in the
 * project, groups and approvals under `$MOLLY_HOME/links`); the window only reads this and follows `changed`.
 */

/** `ok`: linked and readable. `missing`/`invalid`: the path is gone or is not a directory. `unapproved`: the file that lists it has not been approved by the user. */
export const RepoState = Schema.Literals(["ok", "missing", "invalid", "unapproved"]).annotate({
  identifier: "Links.RepoState",
})
export type RepoState = typeof RepoState.Type

export const Repo = Schema.Struct({
  name: Schema.String,
  role: Schema.optionalKey(Schema.String),
  /** The resolved directory. */
  path: Schema.String,
  /** The branch (or short commit) checked out there now, when it could be read. */
  branch: Schema.optionalKey(Schema.String),
  /** The ref the project file pins this repo to. It is shown, never checked out. */
  ref: Schema.optionalKey(Schema.String),
  state: RepoState,
  /** Why a repo is not usable, in a sentence. */
  problem: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "Links.Repo" })
export type Repo = typeof Repo.Type

export const State = Schema.Struct({
  repos: Schema.Array(Repo),
  /** Names of the user's groups, for `/link <group>`. */
  groups: Schema.Array(Schema.String),
  /** The links file itself could not be read; nothing is linked until it is fixed. */
  error: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "Links.State" })
export type State = typeof State.Type

const Refused = Schema.toStandardSchemaV1(Schema.Struct({}))

export const Definition = Rpc.define({
  id: "molly.links",
  methods: {
    state: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
      output: Schema.toStandardSchemaV1(State),
      errors: { unavailable: Refused },
    },
  },
  events: {
    changed: { schema: Schema.toStandardSchemaV1(Schema.Struct({})) },
  },
})
