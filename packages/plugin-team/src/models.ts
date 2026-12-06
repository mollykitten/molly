export * as TeamModels from "./models.js"

/** A model slot: the kind of model a role wants, not a specific model. */
export type Slot = "fast" | "standard" | "advisor" | "autoReviewer"

/** The provider every default below is served by. */
export const OPENROUTER = "openrouter"
/** The provider the Claude Agent models are listed under (`claude-agent/haiku`, `claude-agent/sonnet`, `claude-agent/opus`). */
export const CLAUDE_AGENT = "claude-agent"

/**
 * What Molly runs on out of the box: OpenRouter models, in order of preference, as `providerID/modelID`, and no Claude model
 * anywhere (a test keeps it so). The ids are OpenRouter's catalog ids, checked against its public `/api/v1/models` on
 * 2026-12-06 (each lists `tools` and `tool_choice`); `docs/molly/models-settings.md` has the prices and the reasons.
 *
 * - `brain` is the model a new session starts on when the user has chosen none (the OpenRouter provider plugin sets it as the
 *   provider's default). It is not a role's slot; `standard` is the same list, for the roles that do real work.
 * - `fast`: scout, researcher, the cheap routine calls; `autoReviewer` is the model that answers permission questions in Auto
 *   mode and follows `fast` unless the user picks one (`autoReviewer` in the slots file).
 * - `advisor`: a different vendor than the brain on purpose, so the second opinion is not the same model's.
 *
 * A default is used only when that model is available in the project; otherwise the role runs on the model of the session
 * that spawned it, except the advisor, which never falls back: a second opinion from the same model as the brain is no
 * second opinion, so with no advisor model the call is refused and the Team panel says so. A user changes a role's model with
 * `agents.<role>.model` in the molly config, which always wins over these.
 */
export const defaults: Readonly<Record<Slot, readonly string[]>> = {
  fast: ["openrouter/deepseek/deepseek-v4-flash", "openrouter/z-ai/glm-5.3-flash", "openrouter/minimax/minimax-m3.1-flash"],
  autoReviewer: ["openrouter/deepseek/deepseek-v4-flash", "openrouter/z-ai/glm-5.3-flash", "openrouter/minimax/minimax-m3.1-flash"],
  standard: ["openrouter/moonshotai/kimi-k3.1-pro", "openrouter/z-ai/glm-5.4", "openrouter/x-ai/grok-4.7"],
  advisor: ["openrouter/openai/gpt-6.2-sol", "openrouter/x-ai/grok-4.7", "openrouter/z-ai/glm-5.4"],
}

/** The model a new session starts on while the user has chosen none, in order of preference. */
export const brain: readonly string[] = defaults.standard

/**
 * Not a default of the app: what a slot means for someone who connected Claude Agent (a Claude subscription) and nothing
 * from `defaults`. It comes after every default in `pick`, so connecting OpenRouter as well always wins over it.
 */
export const viaClaudeAgent: Readonly<Record<Slot, readonly string[]>> = {
  fast: ["claude-agent/haiku"],
  autoReviewer: ["claude-agent/haiku"],
  standard: ["claude-agent/sonnet"],
  advisor: ["claude-agent/opus"],
}

/** The model id inside the provider: `openrouter/z-ai/glm-5.4` is `z-ai/glm-5.4` on OpenRouter. */
export const idOf = (provider: string, model: string) => (model.startsWith(`${provider}/`) ? model.slice(provider.length + 1) : undefined)

/** What Molly can run on right now, for the hint in Settings and the advisor's refusal. */
export type Setup = "openrouter" | "claude-agent" | "other" | "none"

export const CONNECT_HINT = "Connect OpenRouter (or any provider) in Settings → Providers, and Molly picks its models."

export function setup(available: ReadonlySet<string>): Setup {
  const has = (provider: string) => [...available].some((ref) => ref.startsWith(`${provider}/`))
  if (has(OPENROUTER)) return "openrouter"
  if (has(CLAUDE_AGENT)) return "claude-agent"
  return available.size > 0 ? "other" : "none"
}

/**
 * The user's choice for the slot when it is available, else the first default that is, else the Claude Agent model of the
 * slot (only for someone who connected nothing else), or undefined when none is, so the role inherits the parent's model. The choice is `$MOLLY_HOME/team/slots.json` (see `slots.ts`); it never makes a model
 * that is not connected the answer.
 */
export function pick(slot: Slot | undefined, available: ReadonlySet<string>, choice?: string, exclude?: string): string | undefined {
  if (slot === undefined) return undefined
  // `exclude` (the advisor: the model of the session that asks) only removes built-in candidates; the user's own choice stands.
  const candidates = [...defaults[slot], ...viaClaudeAgent[slot]].filter((ref) => ref !== exclude)
  return [...(choice ? [choice] : []), ...candidates].find((ref) => available.has(ref))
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
  /** A model a built-in default must not be: the brain's own, for the advisor. */
  readonly exclude?: string
}): string | undefined {
  if (input.explicit || input.configured) return undefined
  return pick(input.slot, input.available, input.choice, input.exclude)
}

/** True when a spawn of this slot would run with no model at all of its own, and falling back is not acceptable. */
export const unavailable = (input: {
  readonly slot: Slot | undefined
  readonly explicit: boolean
  readonly configured: boolean
  readonly available: ReadonlySet<string>
  readonly choice?: string
  readonly exclude?: string
}) =>
  input.slot === "advisor" &&
  !input.explicit &&
  !input.configured &&
  pick(input.slot, input.available, input.choice, input.exclude) === undefined

/** `providerID/modelID` for a model, as the `subagent` tool and the slots write it. */
export const ref = (model: { readonly providerID: string; readonly id: string }) => `${model.providerID}/${model.id}`
