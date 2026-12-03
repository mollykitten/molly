export * as ProfilesRpc from "./profile-rpc.js"

import { Schema } from "effect"
import { Rpc } from "@opencode/schema/rpc"

const Options = Schema.Struct({
  temperature: Schema.optionalKey(Schema.Finite),
  topP: Schema.optionalKey(Schema.Finite),
  topK: Schema.optionalKey(Schema.Finite),
  maxTokens: Schema.optionalKey(Schema.Finite),
  reasoningEffort: Schema.optionalKey(Schema.Literals(["low", "medium", "high"])),
  providerOptions: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
})

const Rule = Schema.Struct({
  tool: Schema.String,
  renameKeys: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  stripFence: Schema.optionalKey(Schema.Array(Schema.String)),
})

const Source = Schema.Literals(["builtin", "user", "project"])

/** One profile as a layer left it, for a list (the Settings → Models screen reads this). */
export const Info = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  /** The last layer that defined or changed it. */
  source: Source,
  match: Schema.Array(Schema.String),
  extends: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
  options: Options,
  editFormat: Schema.optionalKey(Schema.Literals(["edit", "patch"])),
  hideTools: Schema.Array(Schema.String),
  prompt: Schema.optionalKey(Schema.String),
  repair: Schema.Array(Rule),
  /** The fields that are a guess and not a known behavior of the model. */
  guesses: Schema.Array(Schema.String),
}).annotate({ identifier: "Profiles.Info" })
export type Info = typeof Info.Type

/** What a model gets: the winning profile laid over its base, and the pattern that chose it. */
export const Applied = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  source: Source,
  pattern: Schema.String,
  options: Options,
  editFormat: Schema.optionalKey(Schema.Literals(["edit", "patch"])),
  hideTools: Schema.Array(Schema.String),
  prompt: Schema.optionalKey(Schema.String),
  repair: Schema.Array(Rule),
  guesses: Schema.Array(Schema.String),
  reason: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "Profiles.Applied" })
export type Applied = typeof Applied.Type

export const List = Schema.Struct({
  /** False when `MOLLY_PROFILES=0` or a settings file says `"enabled": false`: no profile applies. */
  enabled: Schema.Boolean,
  /** Whether the Team panel names a model's profile. */
  showProfile: Schema.Boolean,
  /** Problems found in the user's files; each names the file and the field. An unapproved project file is one of them. */
  warnings: Schema.Array(Schema.String),
  /** The project's `.molly/profiles.json`: absent, approved, never approved, or changed since it was approved. */
  projectTrust: Schema.Literals(["absent", "trusted", "unapproved", "changed"]),
  /** What `/profiles trust` must be given to approve the file as it is now. */
  projectCode: Schema.optionalKey(Schema.String),
  files: Schema.Struct({ user: Schema.String, project: Schema.String }),
  profiles: Schema.Array(Info),
}).annotate({ identifier: "Profiles.List" })
export type List = typeof List.Type

/**
 * The profiles plugin's RPC, for a settings screen: `list` is every profile after the user's layers, `resolve` is the
 * profile one model gets. Read-only; the user's files are edited by hand (see docs/molly/model-profiles.md).
 */
export const Definition = Rpc.define({
  id: "molly.profiles",
  methods: {
    list: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(List),
      errors: {},
    },
    resolve: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({ providerID: Schema.String, id: Schema.String, modelID: Schema.optionalKey(Schema.String) }),
      ),
      output: Schema.toStandardSchemaV1(Schema.Struct({ profile: Schema.NullOr(Applied) })),
      errors: {},
    },
  },
  events: {},
})
