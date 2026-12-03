export * as ProfileConfig from "./profile-config.js"

import { statSync, readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { ProfileDefaults } from "./profile-defaults.js"
import type { ProfilesRpc } from "./profile-rpc.js"
import { ModelProfile } from "./profile.js"

/**
 * The user's overrides: `~/.molly/profiles.json` (or `$MOLLY_HOME/profiles.json`), then the project's
 * `.molly/profiles.json`. The same shape as the judge's settings files, and for the same reason: it does not touch the
 * opencode config schema, so no client has to be regenerated.
 *
 * ```json
 * {
 *   "enabled": true,
 *   "showProfile": false,
 *   "profiles": {
 *     "glm-5": { "options": { "temperature": 0.5 } },
 *     "my-model": { "match": ["*my-model*"], "extends": "open-model", "prompt": "Answer in one line." },
 *     "kimi-k3": { "disabled": true }
 *   }
 * }
 * ```
 *
 * A profile id that already exists is changed field by field (`options` merge key by key; every other field replaces
 * the old one). A new id needs `match`. `disabled` removes a profile. `MOLLY_PROFILES=0` switches everything off.
 */

export const FILE = "profiles.json"

export interface Parsed {
  readonly overlays: ReadonlyArray<ModelProfile.Overlay>
  readonly enabled?: boolean
  readonly showProfile?: boolean
  readonly warnings: ReadonlyArray<string>
}

export interface Loaded {
  readonly profiles: ReadonlyArray<ModelProfile.Profile>
  /** False when `MOLLY_PROFILES=0` or a file says `"enabled": false`. */
  readonly enabled: boolean
  /** Whether the Team panel names the profile; off unless a file turns it on. */
  readonly showProfile: boolean
  readonly warnings: ReadonlyArray<string>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
const strings = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.every((item) => typeof item === "string") ? (value as string[]) : undefined
const finite = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined)

const OVERLAY_KEYS = ["match", "label", "reason", "extends", "options", "editFormat", "hideTools", "prompt", "repair", "guesses", "disabled"]
const OPTION_KEYS = ["temperature", "topP", "topK", "maxTokens", "reasoningEffort", "providerOptions"]

function parseRepair(value: unknown, warn: (message: string) => void): ModelProfile.RepairRule[] | undefined {
  if (!Array.isArray(value)) return undefined
  const rules: ModelProfile.RepairRule[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.tool !== "string" || item.tool === "") {
      warn("a repair rule needs a `tool`")
      continue
    }
    const rename = isRecord(item.renameKeys) ? Object.entries(item.renameKeys).filter((entry): entry is [string, string] => typeof entry[1] === "string") : []
    const fence = strings(item.stripFence)
    rules.push({
      tool: item.tool,
      ...(rename.length > 0 ? { renameKeys: Object.fromEntries(rename) } : {}),
      ...(fence && fence.length > 0 ? { stripFence: fence } : {}),
    })
  }
  return rules
}

function parseOptions(value: unknown, warn: (message: string) => void): ModelProfile.Options | undefined {
  if (!isRecord(value)) return undefined
  const options: { -readonly [K in keyof ModelProfile.Options]: ModelProfile.Options[K] } = {}
  for (const key of Object.keys(value)) if (!OPTION_KEYS.includes(key)) warn(`unknown option \`${key}\` ignored`)
  const temperature = finite(value.temperature)
  if (temperature !== undefined && temperature >= 0 && temperature <= 2) options.temperature = temperature
  else if (value.temperature !== undefined) warn("`temperature` must be a number from 0 to 2")
  const topP = finite(value.topP)
  if (topP !== undefined && topP > 0 && topP <= 1) options.topP = topP
  else if (value.topP !== undefined) warn("`topP` must be a number above 0 and at most 1")
  const topK = finite(value.topK)
  if (topK !== undefined && topK >= 1 && Number.isInteger(topK)) options.topK = topK
  else if (value.topK !== undefined) warn("`topK` must be a whole number from 1")
  const maxTokens = finite(value.maxTokens)
  if (maxTokens !== undefined && maxTokens >= 1 && Number.isInteger(maxTokens)) options.maxTokens = maxTokens
  else if (value.maxTokens !== undefined) warn("`maxTokens` must be a whole number from 1")
  if (value.reasoningEffort === "low" || value.reasoningEffort === "medium" || value.reasoningEffort === "high")
    options.reasoningEffort = value.reasoningEffort
  else if (value.reasoningEffort !== undefined) warn("`reasoningEffort` must be low, medium or high")
  if (isRecord(value.providerOptions)) options.providerOptions = value.providerOptions
  else if (value.providerOptions !== undefined) warn("`providerOptions` must be an object")
  return options
}

/** One file. A field that does not fit is dropped with a warning; a file that is not JSON is ignored with one. */
export function parse(text: string): Parsed {
  const warnings: string[] = []
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { overlays: [], warnings: ["not valid JSON"] }
  }
  if (!isRecord(json)) return { overlays: [], warnings: ["expected an object with `profiles`"] }
  const overlays: ModelProfile.Overlay[] = []
  if (json.profiles !== undefined && !isRecord(json.profiles)) warnings.push("`profiles` must be an object keyed by profile id")
  for (const [id, raw] of Object.entries(isRecord(json.profiles) ? json.profiles : {})) {
    const warn = (message: string) => warnings.push(`${id}: ${message}`)
    if (!isRecord(raw)) {
      warn("expected an object")
      continue
    }
    for (const key of Object.keys(raw)) if (!OVERLAY_KEYS.includes(key)) warn(`unknown field \`${key}\` ignored`)
    const match = strings(raw.match)
    if (raw.match !== undefined && !match) warn("`match` must be a list of strings")
    const hide = strings(raw.hideTools)
    if (raw.hideTools !== undefined && !hide) warn("`hideTools` must be a list of strings")
    const guesses = strings(raw.guesses)
    const options = parseOptions(raw.options, warn)
    const repair = parseRepair(raw.repair, warn)
    const editFormat = raw.editFormat === "edit" || raw.editFormat === "patch" ? raw.editFormat : undefined
    if (raw.editFormat !== undefined && !editFormat) warn("`editFormat` must be edit or patch")
    const text = (key: string) => (typeof raw[key] === "string" ? (raw[key] as string) : undefined)
    overlays.push({
      id,
      ...(raw.disabled === true ? { disabled: true } : {}),
      ...(match ? { match } : {}),
      ...(text("label") !== undefined ? { label: text("label") } : {}),
      ...(text("reason") !== undefined ? { reason: text("reason") } : {}),
      ...(text("extends") !== undefined ? { extends: text("extends") } : {}),
      ...(options ? { options } : {}),
      ...(editFormat ? { editFormat } : {}),
      ...(hide ? { hideTools: hide } : {}),
      ...(text("prompt") !== undefined ? { prompt: text("prompt") } : {}),
      ...(repair ? { repair } : {}),
      ...(guesses ? { guesses } : {}),
    })
  }
  return {
    overlays,
    ...(typeof json.enabled === "boolean" ? { enabled: json.enabled } : {}),
    ...(typeof json.showProfile === "boolean" ? { showProfile: json.showProfile } : {}),
    warnings,
  }
}

/** `MOLLY_PROFILES=0` (or `false`, `off`, `no`) switches the whole system off, without a rebuild. */
export const enabledByEnv = (env: Record<string, string | undefined>) =>
  !["0", "false", "off", "no"].includes(env.MOLLY_PROFILES?.trim().toLowerCase() ?? "")

export function home(env: Record<string, string | undefined> = process.env): string {
  const set = env.MOLLY_HOME?.trim()
  return set ? path.resolve(set) : path.join(os.homedir(), ".molly")
}

export const files = (directory: string, env: Record<string, string | undefined> = process.env) => ({
  user: path.join(home(env), FILE),
  project: path.join(directory, ".molly", FILE),
})

const stamp = (file: string) => {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}
const read = (file: string) => {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return undefined
  }
}

const cache = new Map<string, { readonly stamp: string; readonly loaded: Loaded }>()

/**
 * The folded profiles for a project. Read again when either file changes, so an edit applies to the next request
 * without a restart; an unreadable file never half-applies.
 */
export function load(directory: string, env: Record<string, string | undefined> = process.env): Loaded {
  const where = files(directory, env)
  const key = `${where.user}\n${where.project}\n${env.MOLLY_PROFILES ?? ""}`
  const now = `${stamp(where.user)}:${stamp(where.project)}`
  const hit = cache.get(key)
  if (hit?.stamp === now) return hit.loaded

  const warnings: string[] = []
  const layers: Array<{ layer: ModelProfile.Layer; overlays: ReadonlyArray<ModelProfile.Overlay> }> = [
    { layer: "builtin", overlays: ProfileDefaults.builtin },
  ]
  let enabled = enabledByEnv(env)
  let showProfile = false
  for (const [layer, file] of [["user", where.user], ["project", where.project]] as const) {
    const text = read(file)
    if (text === undefined) continue
    const parsed = parse(text)
    warnings.push(...parsed.warnings.map((message) => `${file}: ${message}`))
    if (parsed.enabled !== undefined) enabled = enabled && parsed.enabled
    if (parsed.showProfile !== undefined) showProfile = parsed.showProfile
    layers.push({ layer, overlays: parsed.overlays })
  }
  // A new profile with no pattern can never match; saying so beats a silent no-op.
  // (A built-in with no pattern, `open-model`, is a base that others extend, so it stays.)
  const builtinIDs = new Set(ProfileDefaults.builtin.map((overlay) => overlay.id))
  const profiles = ModelProfile.fold(layers).filter((profile) => {
    if (profile.match.length > 0 || builtinIDs.has(profile.id)) return true
    warnings.push(`${profile.id}: a new profile needs \`match\``)
    return false
  })
  const loaded: Loaded = { profiles, enabled, showProfile, warnings }
  cache.set(key, { stamp: now, loaded })
  return loaded
}

/** The profile a model gets in a project, or undefined when profiles are switched off. */
export function resolve(
  directory: string,
  model: ModelProfile.ModelIds,
  env: Record<string, string | undefined> = process.env,
): ModelProfile.Resolved | undefined {
  const loaded = load(directory, env)
  return loaded.enabled ? ModelProfile.resolve(loaded.profiles, model) : undefined
}

/** A resolved profile as the RPC and the dump show it. */
export function applied(resolved: ModelProfile.Resolved): ProfilesRpc.Applied {
  return {
    id: resolved.id,
    label: resolved.label,
    source: resolved.source,
    pattern: resolved.pattern,
    options: resolved.options,
    ...(resolved.editFormat ? { editFormat: resolved.editFormat } : {}),
    hideTools: [...resolved.hideTools],
    ...(resolved.prompt ? { prompt: resolved.prompt } : {}),
    repair: [...resolved.repair],
    guesses: [...resolved.guesses],
    ...(resolved.reason ? { reason: resolved.reason } : {}),
  }
}

/** Every profile after the user's layers, for a settings screen. */
export function describe(directory: string, env: Record<string, string | undefined> = process.env): ProfilesRpc.List {
  const loaded = load(directory, env)
  return {
    enabled: loaded.enabled,
    showProfile: loaded.showProfile,
    warnings: [...loaded.warnings],
    files: files(directory, env),
    profiles: loaded.profiles.map((profile) => ({
      id: profile.id,
      label: profile.label ?? profile.id,
      source: profile.source,
      match: [...profile.match],
      ...(profile.extends ? { extends: profile.extends } : {}),
      ...(profile.reason ? { reason: profile.reason } : {}),
      options: profile.options ?? {},
      ...(profile.editFormat ? { editFormat: profile.editFormat } : {}),
      hideTools: [...(profile.hideTools ?? [])],
      ...(profile.prompt ? { prompt: profile.prompt } : {}),
      repair: [...(profile.repair ?? [])],
      guesses: [...(profile.guesses ?? [])],
    })),
  }
}
