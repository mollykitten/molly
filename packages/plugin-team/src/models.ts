export * as TeamModels from "./models.js"

/** A model slot: the kind of model a role wants, not a specific model. */
export type Slot = "fast" | "standard" | "advisor"

/**
 * Default models per slot, in order of preference, as `providerID/modelID`. They are only used when the model is
 * available in the project; otherwise the role runs on the model of the session that spawned it. A user changes a
 * role's model with `agents.<role>.model` in the molly config, which always wins over these.
 * The advisor id is a best guess at the catalog id of Kimi K3.1 Pro; verify it against your provider list.
 */
export const defaults: Readonly<Record<Slot, readonly string[]>> = {
  fast: ["anthropic/claude-haiku-5-5"],
  standard: ["anthropic/claude-sonnet-5-5"],
  advisor: ["moonshotai/kimi-k3.1-pro", "moonshotai/kimi-k3.1-pro-latest"],
}

/** The first default of the slot that is available, or undefined when none is, so the role inherits the parent's model. */
export function pick(slot: Slot | undefined, available: ReadonlySet<string>): string | undefined {
  if (slot === undefined) return undefined
  return defaults[slot].find((ref) => available.has(ref))
}

/** What `subagent` should receive as `model` for a spawn, or undefined to leave the choice to the agent and the parent. */
export function spawnModel(input: {
  readonly slot: Slot | undefined
  /** The caller named a model or continues an existing child: leave it alone. */
  readonly explicit: boolean
  /** The role has a model from config or from an agent file: that already decides. */
  readonly configured: boolean
  readonly available: ReadonlySet<string>
}): string | undefined {
  if (input.explicit || input.configured) return undefined
  return pick(input.slot, input.available)
}

/** `providerID/modelID` for a model, as the `subagent` tool and the slots write it. */
export const ref = (model: { readonly providerID: string; readonly id: string }) => `${model.providerID}/${model.id}`
