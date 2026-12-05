export * as MollyOnboarding from "./molly-onboarding.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

/**
 * The first-run setup ("onboarding"): whether the user has been through it, kept by the server in
 * `$MOLLY_HOME/onboarding.json` so it is one answer for every window, not a flag in one browser's storage. Finishing or
 * skipping it both count as done. Only the window's own buttons call this; it is not in Code Mode's route list.
 */

export const State = Schema.Struct({
  done: Schema.Boolean,
  /** When it was finished or skipped, ms since epoch. */
  at: Schema.optionalKey(Schema.Number),
  /** Only in an answer of `get` that says not done: this server already has sessions, so it has been used before. */
  existing: Schema.optionalKey(Schema.Boolean),
}).annotate({ identifier: "MollyOnboarding.State" })
export type State = typeof State.Type

const Empty = Schema.Struct({})

export const Definition = Rpc.define({
  id: "molly.onboarding",
  methods: {
    /** The file read again on every call. A missing or damaged file is `done: false`. */
    get: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(State),
    },
    /** Marks the setup as done (finished or skipped). */
    finish: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(State),
    },
    /** Marks it as not done: the next window opens the setup ("Run setup again"). */
    reset: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(State),
    },
  },
  events: {
    changed: { schema: Schema.toStandardSchemaV1(Empty) },
  },
})
