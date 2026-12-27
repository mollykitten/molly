export * as MollyModels from "./molly-models.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

/**
 * The RPC behind Settings → Models in the Quiet settings screen: which model does what, in one answer. The server side
 * lives in `packages/core/src/plugin/molly/models-settings.ts`. It composes what the other molly plugins already know
 * (the team roles and slots, the routing and spend files, the model profiles) and writes only what a person can set
 * here: `agents.<role>.model` in the global or the project molly config, the slot file and the routing file under
 * `$MOLLY_HOME`. It never writes a project's routing file or profile file, and never approves a trust store.
 *
 * The client never names a file. A project is the location of the call.
 */

/** Which config a write goes to: the user's own, or the project's (code that came with the repository). */
export const Layer = Schema.Literals(["global", "project"]).annotate({ identifier: "MollyModels.Layer" })
export type Layer = typeof Layer.Type

export const Slot = Schema.Literals(["fast", "standard", "advisor", "autoReviewer"]).annotate({ identifier: "MollyModels.Slot" })
export type Slot = typeof Slot.Type

/** Where a role's model comes from. Same words as the Team panel (`Team.Role.modelSource`). */
export const Source = Schema.Literals(["config", "default", "inherited", "none"]).annotate({
  identifier: "MollyModels.Source",
})
export type Source = typeof Source.Type

export const Role = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["brain", "role", "advisor"]),
  chatgpt: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The slot the role asks for, null for the brain (it runs on the model of its session). */
  slot: Schema.NullOr(Slot),
  /** The model a spawn of the role gets now, `providerID/modelID`; null while it inherits the session's. */
  model: Schema.NullOr(Schema.String),
  source: Source,
  /** What each config layer says (`agents.<role>.model`), null when it says nothing. */
  global: Schema.NullOr(Schema.String),
  project: Schema.NullOr(Schema.String),
  /** False for the advisor while no model is available for it: a call is refused and the brain is told. */
  available: Schema.Boolean,
}).annotate({ identifier: "MollyModels.Role" })
export type Role = typeof Role.Type

export const SlotRow = Schema.Struct({
  slot: Slot,
  /** The built-in defaults, in order of preference. */
  defaults: Schema.Array(Schema.String),
  /** The user's choice (`$MOLLY_HOME/team/slots.json`), null when none. */
  override: Schema.NullOr(Schema.String),
  /** The model a role of this slot gets now, null when none of the candidates is available. */
  effective: Schema.NullOr(Schema.String),
}).annotate({ identifier: "MollyModels.SlotRow" })
export type SlotRow = typeof SlotRow.Type

/** A model the pickers offer: connected, `providerID/modelID`. */
export const Routing = Schema.Struct({
  /** The cheap model for titles, summaries and aux calls (`cheap` in the user's routing file). */
  cheap: Schema.NullOr(Schema.String),
  /** What the project's routing file adds to it, when the user's own file allows that. */
  cheapEffective: Schema.NullOr(Schema.String),
  escalation: Schema.Struct({
    /** The stronger model that is offered, in the user's file. */
    model: Schema.NullOr(Schema.String),
    judgeFailures: Schema.Number,
    toolFailures: Schema.Number,
    /** Switch without asking. Only the user's file sets it. */
    auto: Schema.Boolean,
  }),
}).annotate({ identifier: "MollyModels.Routing" })
export type Routing = typeof Routing.Type

export const CapScope = Schema.Literals(["session", "day", "month"]).annotate({ identifier: "MollyModels.CapScope" })
export type CapScope = typeof CapScope.Type

export const Cap = Schema.Struct({
  scope: CapScope,
  /** The user's cap in dollars, null when none (or the environment's, see `fromEnv`). */
  global: Schema.NullOr(Schema.Number),
  /** The project's cap; it can only lower the user's. */
  project: Schema.NullOr(Schema.Number),
  /** `min` of the two and the environment's (`MOLLY_CAP_*`), what stops a request. */
  effective: Schema.NullOr(Schema.Number),
  /** Spent in this window, null for `session` (a session is counted while it runs, not here). */
  spent: Schema.NullOr(Schema.Number),
  /**
   * The built-in warning amount in dollars while `effective` is null: a notice at that spend, never a stop. Null when there is
   * a cap or no default for the scope (the month).
   */
  warnAbove: Schema.optionalKey(Schema.NullOr(Schema.Number)),
}).annotate({ identifier: "MollyModels.Cap" })
export type Cap = typeof Cap.Type

export const ProfileSource = Schema.Literals(["builtin", "user", "project"]).annotate({
  identifier: "MollyModels.ProfileSource",
})

/** A model profile as the list shows it: the fields the screen turns into "what it sets". */
export const ProfileRow = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  source: ProfileSource,
  match: Schema.Array(Schema.String),
  temperature: Schema.NullOr(Schema.Number),
  topP: Schema.NullOr(Schema.Number),
  topK: Schema.NullOr(Schema.Number),
  maxTokens: Schema.NullOr(Schema.Number),
  reasoningEffort: Schema.NullOr(Schema.Literals(["low", "medium", "high"])),
  editFormat: Schema.NullOr(Schema.Literals(["edit", "patch"])),
  hideTools: Schema.Array(Schema.String),
  hasPrompt: Schema.Boolean,
  repairRules: Schema.Number,
  /** The fields that are a guess and not a known behavior of the model. */
  guesses: Schema.Array(Schema.String),
}).annotate({ identifier: "MollyModels.ProfileRow" })
export type ProfileRow = typeof ProfileRow.Type

export const Profiles = Schema.Struct({
  enabled: Schema.Boolean,
  rows: Schema.Array(ProfileRow),
  /** The project's `.molly/profiles.json`: absent, approved, never approved, or changed since it was approved. */
  projectTrust: Schema.Literals(["absent", "trusted", "unapproved", "changed"]),
  /** What `/profiles trust` must be given to approve the file as it is now. */
  projectCode: Schema.NullOr(Schema.String),
  warnings: Schema.Array(Schema.String),
}).annotate({ identifier: "MollyModels.Profiles" })
export type Profiles = typeof Profiles.Type

export const Files = Schema.Struct({
  /** The user's home directory, so a window can show `~` for it. Every path below is absolute. */
  home: Schema.String,
  /** The user's config the role pickers write to. */
  globalConfig: Schema.String,
  /** The project's config file a project write goes to. */
  projectConfig: Schema.String,
  routing: Schema.String,
  slots: Schema.String,
  profiles: Schema.String,
  projectProfiles: Schema.String,
}).annotate({ identifier: "MollyModels.Files" })
export type Files = typeof Files.Type

export const View = Schema.Struct({
  /** The project of the call, null when there is none. */
  directory: Schema.NullOr(Schema.String),
  roles: Schema.Array(Role),
  chatgpt: Schema.optionalKey(Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String }))),
  slots: Schema.Array(SlotRow),
  routing: Routing,
  caps: Schema.Array(Cap),
  profiles: Profiles,
  files: Files,
  /**
   * Where the models come from now: the provider the built-in defaults are served by (`openrouter`), Claude Agent only
   * (slots map to Claude, which is not the app's default), some other provider, or nothing. `hint` is the one line to show
   * while nothing the defaults can use is connected ("Connect OpenRouter ..."), null otherwise.
   */
  setup: Schema.optionalKey(
    Schema.Struct({
      provider: Schema.Literals(["openrouter", "claude-agent", "other", "none"]),
      hint: Schema.NullOr(Schema.String),
    }),
  ),
  /** Notes about files that could not be read, so a typo does not pass as "nothing set". */
  warnings: Schema.Array(Schema.String),
}).annotate({ identifier: "MollyModels.View" })
export type View = typeof View.Type

export const RoutingPatch = Schema.Struct({
  /** `null` clears it. */
  cheap: Schema.optionalKey(Schema.NullOr(Schema.String)),
  escalationModel: Schema.optionalKey(Schema.NullOr(Schema.String)),
  auto: Schema.optionalKey(Schema.Boolean),
}).annotate({ identifier: "MollyModels.RoutingPatch" })
export type RoutingPatch = typeof RoutingPatch.Type

const Invalid = Schema.toStandardSchemaV1(Schema.Struct({ reason: Schema.String }))
const Empty = Schema.Struct({})

export const Definition = Rpc.define({
  id: "molly.models",
  methods: {
    /** Everything the screen shows, for the project of the call's location. Files are read again on every call. */
    read: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(View),
    },
    setChatGPT: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ role: Schema.String, id: Schema.NullOr(Schema.String) })),
      output: Schema.toStandardSchemaV1(View),
      errors: { invalid: Invalid },
    },
    /** `agents.<role>.model` in the user's config (`global`) or the project's. `null` removes the key. */
    setRole: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({ layer: Layer, role: Schema.String, model: Schema.NullOr(Schema.String) }),
      ),
      output: Schema.toStandardSchemaV1(View),
      errors: { invalid: Invalid },
    },
    /** A slot's model in the user's slot file. Only the user's: a repository must not redirect the roles. */
    setSlot: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ slot: Slot, model: Schema.NullOr(Schema.String) })),
      output: Schema.toStandardSchemaV1(View),
      errors: { invalid: Invalid },
    },
    /** The user's routing file, patched in place so every other key survives. */
    setRouting: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ patch: RoutingPatch })),
      output: Schema.toStandardSchemaV1(View),
      errors: { invalid: Invalid },
    },
    /**
     * A cap in dollars. `project` writes `.molly/routing.json` and refuses an amount above the user's own cap: a
     * project can only lower a cap (`invalid`). `null` removes the cap of that layer.
     */
    setCap: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({ layer: Layer, scope: CapScope, amount: Schema.NullOr(Schema.Number) }),
      ),
      output: Schema.toStandardSchemaV1(View),
      errors: { invalid: Invalid },
    },
  },
  events: {},
})
