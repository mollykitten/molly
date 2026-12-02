export * as JudgeConfig from "./judge-config.js"

import { Option, Schema } from "effect"
import type { JudgeVerdict } from "./verdict.js"

/** Project settings, read from the project directory. They override the global file. */
export const PROJECT_FILE = ".molly/judge.json"
/** Global settings, in the judge's directory under `MOLLY_HOME` (`~/.molly/judge/settings.json`). */
export const GLOBAL_FILE = "settings.json"

export const MAX_ROUNDS_LIMIT = 10

/**
 * Which sessions the judge checks before they may finish:
 * - `executors`: sessions started by another session, such as subagents, whose agent can edit files (the default);
 * - `always`: every session, including the interactive one the user talks to;
 * - `off`: none.
 * A session can override this with `/judge on` or `/judge off`.
 */
export type Mode = "off" | "executors" | "always"

export interface Config {
  readonly mode: Mode
  /** Models to prefer as judge, as `provider/model`. Available models from other families follow them automatically. */
  readonly models: ReadonlyArray<string>
  /** How many times the judge may send the work back before it asks the user. */
  readonly maxRounds: number
  /**
   * Whether an automatically chosen judge may belong to another provider than the worker's. Off by default, because
   * the digest goes to the judge's provider. Models named in `models` may always be any provider's.
   */
  readonly allowOtherProviders: boolean
}

export const DEFAULTS: Config = { mode: "executors", models: [], maxRounds: 3, allowOtherProviders: false }

const Raw = Schema.Struct({
  mode: Schema.optionalKey(Schema.Literals(["off", "executors", "always"])),
  models: Schema.optionalKey(Schema.Array(Schema.String)),
  maxRounds: Schema.optionalKey(Schema.Number),
  allowOtherProviders: Schema.optionalKey(Schema.Boolean),
})
const decodeRaw = Schema.decodeUnknownOption(Schema.fromJsonString(Raw))

export type Partial = { -readonly [K in keyof Config]?: Config[K] }

/** One settings file. An unreadable file is ignored with a reason, never half-applied. */
export function parse(text: string): { readonly value: Partial; readonly warning?: string } {
  const raw = Option.getOrUndefined(decodeRaw(text))
  if (raw === undefined) return { value: {}, warning: "not valid judge settings (expected mode, models, maxRounds)" }
  const value: Partial = {}
  if (raw.mode !== undefined) value.mode = raw.mode
  if (raw.models !== undefined) value.models = raw.models.map((item) => item.trim()).filter(Boolean)
  if (raw.maxRounds !== undefined && Number.isFinite(raw.maxRounds))
    value.maxRounds = Math.min(MAX_ROUNDS_LIMIT, Math.max(1, Math.floor(raw.maxRounds)))
  if (raw.allowOtherProviders !== undefined) value.allowOtherProviders = raw.allowOtherProviders
  return { value }
}

/** `MOLLY_JUDGE` (`off`, `executors`, `always`), `MOLLY_JUDGE_MODELS` (comma-separated), `MOLLY_JUDGE_MAX_ROUNDS` and `MOLLY_JUDGE_ANY_PROVIDER`. */
export function fromEnv(env: Record<string, string | undefined>): Partial {
  const value: Partial = {}
  const mode = env.MOLLY_JUDGE?.trim().toLowerCase()
  if (mode === "off" || mode === "executors" || mode === "always") value.mode = mode
  const models = env.MOLLY_JUDGE_MODELS?.split(",")
    .map((item) => item.trim())
    .filter(Boolean)
  if (models && models.length > 0) value.models = models
  const rounds = Number.parseInt(env.MOLLY_JUDGE_MAX_ROUNDS ?? "", 10)
  if (Number.isFinite(rounds)) value.maxRounds = Math.min(MAX_ROUNDS_LIMIT, Math.max(1, rounds))
  const any = env.MOLLY_JUDGE_ANY_PROVIDER?.trim().toLowerCase()
  if (any === "1" || any === "true") value.allowOtherProviders = true
  if (any === "0" || any === "false") value.allowOtherProviders = false
  return value
}

/** Later layers win: defaults, global file, project file, environment. */
export function merge(...layers: ReadonlyArray<Partial>): Config {
  return layers.reduce<Config>((config, layer) => ({ ...config, ...definedOnly(layer) }), DEFAULTS)
}

function definedOnly(layer: Partial): Partial {
  return Object.fromEntries(Object.entries(layer).filter(([, value]) => value !== undefined)) as Partial
}

/** Whether a session is checked, given the mode, a per-session override and what kind of session it is. */
export function applies(input: {
  readonly mode: Mode
  readonly override?: "on" | "off"
  readonly isExecutor: boolean
}): boolean {
  if (input.override === "on") return true
  if (input.override === "off") return false
  if (input.mode === "off") return false
  return input.mode === "always" || input.isExecutor
}

export interface Loop {
  /** How many times the work was sent back since the user last spoke. */
  readonly rounds: number
  /** Set once the user was asked, so the turn that question causes is not judged again. */
  readonly parked: boolean
}

export const FRESH: Loop = { rounds: 0, parked: false }

export type Step =
  | { readonly action: "accept"; readonly loop: Loop }
  | { readonly action: "steer"; readonly loop: Loop }
  | { readonly action: "ask_user"; readonly loop: Loop; readonly capped: boolean }

/**
 * What to do with a verdict. "Not done" sends the reasons back until `maxRounds` have been spent, then hands the work
 * to the user instead of looping again.
 */
export function step(loop: Loop, verdict: JudgeVerdict.Kind, maxRounds: number): Step {
  if (verdict === "done") return { action: "accept", loop: FRESH }
  if (verdict === "needs_user") return { action: "ask_user", loop: { ...loop, parked: true }, capped: false }
  if (loop.rounds >= maxRounds) return { action: "ask_user", loop: { ...loop, parked: true }, capped: true }
  return { action: "steer", loop: { rounds: loop.rounds + 1, parked: false } }
}
