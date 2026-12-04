export * as TeamModels from "./models.js"

/** A model slot: the kind of model a role wants, not a specific model. */
export type Slot = "fast" | "standard" | "advisor" | "autoReviewer"

/**
 * Default models per slot, in order of preference, as `providerID/modelID`. They are only used when the model is
 * available in the project; otherwise the role runs on the model of the session that spawned it, except the advisor,
 * which never falls back: a second opinion from the same model as the brain is no second opinion, so with no advisor
 * model the call is refused and the Team panel says so. A user changes a role's model with `agents.<role>.model` in the
 * molly config, which always wins over these.
 */
export const defaults: Readonly<Record<Slot, readonly string[]>> = {
  fast: ["anthropic/claude-haiku-5-5"],
  // Not a role's slot: the model that answers permission questions in Auto mode. It follows `fast` unless the user picks one
  // (`autoReviewer` in the slots file; the default of the fast slot is the same list).
  autoReviewer: ["anthropic/claude-haiku-5-5"],
  standard: ["anthropic/claude-sonnet-5-5"],
  // OpenRouter's catalog id (`moonshotai/kimi-k3.1-pro`, checked against its public /api/v1/models), then Moonshot's own
  // provider, then the id this project's maintainer serves it under.
  advisor: ["openrouter/moonshotai/kimi-k3.1-pro", "moonshotai/kimi-k3.1-pro", "lutheos/kimi-k3.1-pro-abliterated"],
}

/**
 * The user's choice for the slot when it is available, else the first default that is, or undefined when none is, so the
 * role inherits the parent's model. The choice is `$MOLLY_HOME/team/slots.json` (see `slots.ts`); it never makes a model
 * that is not connected the answer.
 */
export function pick(slot: Slot | undefined, available: ReadonlySet<string>, choice?: string): string | undefined {
  if (slot === undefined) return undefined
  return [...(choice ? [choice] : []), ...defaults[slot]].find((ref) => available.has(ref))
}

/** What `subagent` should receive as `model` for a spawn, or undefined to leave the choice to the agent and the parent. */
export function spawnModel(input: {
  readonly slot: Slot | undefined
  /** The caller named a model, or continues an existing child of the same role: leave it alone. */
  readonly explicit: boolean
  /** The role has a model from config or from an agent file: that already decides. */
  readonly configured: boolean
  readonly available: ReadonlySet<string>
  /** The user's choice for the slot. */
  readonly choice?: string
}): string | undefined {
  if (input.explicit || input.configured) return undefined
  return pick(input.slot, input.available, input.choice)
}

/** True when a spawn of this slot would run with no model at all of its own, and falling back is not acceptable. */
export const unavailable = (input: {
  readonly slot: Slot | undefined
  readonly explicit: boolean
  readonly configured: boolean
  readonly available: ReadonlySet<string>
  readonly choice?: string
}) =>
  input.slot === "advisor" &&
  !input.explicit &&
  !input.configured &&
  pick(input.slot, input.available, input.choice) === undefined

/** `providerID/modelID` for a model, as the `subagent` tool and the slots write it. */
export const ref = (model: { readonly providerID: string; readonly id: string }) => `${model.providerID}/${model.id}`
