export * as ClaudeModels from "./claude-import-models.js"

import { TeamModels } from "@opencode/plugin-team/models"

/** The provider the Claude Agent models are listed under: `claude-agent/haiku`, `claude-agent/sonnet`, `claude-agent/opus`. */
export const PROVIDER = "claude-agent"

export interface Mapping {
  /** What the Claude file says. */
  readonly claude: string
  /** `provider/model`; absent when the agent is left without a model of its own (it runs on the model that starts it). */
  readonly mapped?: string
  readonly note: string
}

export interface Context {
  /** `provider/model` of every model Molly can use now. */
  readonly available: ReadonlySet<string>
  /** The user's choice per slot (`$MOLLY_HOME/team/slots.json`). */
  readonly slots: Readonly<Partial<Record<TeamModels.Slot, string>>>
}

type Family = "haiku" | "sonnet" | "opus"

/** The family a Claude model value names: an alias (`sonnet`) or a full id (`claude-opus-5-5`). `fable` is the top tier, like `opus`. */
export function familyOf(value: string): Family | undefined {
  const text = value.trim().toLowerCase()
  if (text.includes("haiku")) return "haiku"
  if (text.includes("sonnet")) return "sonnet"
  if (text.includes("opus") || text.includes("fable")) return "opus"
  return undefined
}

const SLOT: Record<Exclude<Family, "opus">, TeamModels.Slot> = { haiku: "fast", sonnet: "standard" }

/**
 * What a Claude agent's `model` becomes in Molly:
 * - `inherit` or nothing: no model of its own, and nothing to say;
 * - Claude Agent is connected: the same family there (`claude-agent/haiku`, a full id when that exact model is listed);
 * - otherwise by what the model is for: haiku is the `fast` slot's model, sonnet the `standard` slot's, opus the brain's
 *   (so the agent keeps no model and runs on the one that started it);
 * - a value that names none of them is left empty, with the reason.
 * Nothing here ever points at a model that is not available.
 */
export function map(claude: string | undefined, context: Context): Mapping | undefined {
  const value = claude?.trim()
  if (!value || value.toLowerCase() === "inherit") return undefined

  const family = familyOf(value)
  if (!family) {
    return { claude: value, note: `Unknown model "${value.slice(0, 60)}": left empty, so it uses the model of the session that starts it.` }
  }

  const exact = `${PROVIDER}/${value}`
  if (context.available.has(exact)) return { claude: value, mapped: exact, note: "Same model through Claude Agent." }
  const alias = `${PROVIDER}/${family}`
  if (context.available.has(alias)) return { claude: value, mapped: alias, note: "Same model family through Claude Agent." }

  if (family === "opus") {
    return { claude: value, note: "Left empty: it runs on the brain's model, the one of the session that starts it." }
  }

  const slot = SLOT[family]
  const picked = TeamModels.pick(slot, context.available, context.slots[slot])
  if (picked) return { claude: value, mapped: picked, note: `Mapped to the "${slot}" slot's model.` }
  return { claude: value, note: `Left empty: no model is available for the "${slot}" slot, so it uses the model of the session that starts it.` }
}
