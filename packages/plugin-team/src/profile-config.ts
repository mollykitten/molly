export * as ProfileConfig from "./profile-config.js"

import { statSync, readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { ProfileDefaults } from "./profile-defaults.js"
import { ProfileRepair } from "./profile-repair.js"
import { ProfileTrust } from "./profile-trust.js"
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
 * The project file is untrusted until the user approves its exact content (`/profiles trust <code>`, see
 * `ProfileTrust`). Until then only `options.temperature`, `topP` and `topK` of a profile that already exists apply from
 * it; `prompt`, `providerOptions`, `hideTools`, `match`, `disabled`, `repair`, `editFormat`, `enabled` and new profiles are
 * ignored, with a warning. Once approved it applies fully, except that it can never change what Claude and GPT models get.
 * The user's own file is always trusted.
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
  /** Profiles from the built-ins and the user's file only: what Claude and GPT models are resolved against. */
  readonly base: ReadonlyArray<ModelProfile.Profile>
  /** The project file: absent, or approved, never approved, or changed since it was approved. */
  readonly project: { readonly state: "absent" | ProfileTrust.State; readonly code?: string }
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
    if (item.tool === "*") {
      warn("a repair rule must name its tool; `*` is not allowed")
      continue
    }
    const rename = isRecord(item.renameKeys) ? Object.entries(item.renameKeys).filter((entry): entry is [string, string] => typeof entry[1] === "string") : []
    const asked = strings(item.stripFence) ?? []
    const fence = asked.filter((field) => !ProfileRepair.FILE_CONTENT_FIELDS.has(field))
    if (fence.length < asked.length) warn(`\`stripFence\` is not allowed on file content fields (${[...ProfileRepair.FILE_CONTENT_FIELDS].join(", ")})`)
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

export const trustFile = (env: Record<string, string | undefined> = process.env) => path.join(home(env), "profiles", ProfileTrust.FILE)

/** What an unapproved project file may still say: a number or two for a profile that already exists. */
function untrusted(overlays: ReadonlyArray<ModelProfile.Overlay>, known: ReadonlySet<string>): ModelProfile.Overlay[] {
  return overlays.flatMap((overlay) => {
    const { temperature, topP, topK } = overlay.options ?? {}
    const options = {
      ...(temperature !== undefined ? { temperature } : {}),
      ...(topP !== undefined ? { topP } : {}),
      ...(topK !== undefined ? { topK } : {}),
    }
    return known.has(overlay.id) && !overlay.disabled && Object.keys(options).length > 0 ? [{ id: overlay.id, options }] : []
  })
}

/**
 * The folded profiles for a project. Read again when any of the files changes, so an edit applies to the next request
 * without a restart; an unreadable file never half-applies. The project file is applied in full only while its exact
 * content is approved.
 */
export function load(directory: string, env: Record<string, string | undefined> = process.env): Loaded {
  const where = files(directory, env)
  const store = trustFile(env)
  const key = `${where.user}\n${where.project}\n${store}\n${env.MOLLY_PROFILES ?? ""}`
  const now = `${stamp(where.user)}:${stamp(where.project)}:${stamp(store)}`
  const hit = cache.get(key)
  if (hit?.stamp === now) return hit.loaded

  const warnings: string[] = []
  const builtin = { layer: "builtin" as const, overlays: ProfileDefaults.builtin }
  const layers: Array<{ layer: ModelProfile.Layer; overlays: ReadonlyArray<ModelProfile.Overlay> }> = [builtin]
  let enabled = enabledByEnv(env)
  let showProfile = false
  let project: Loaded["project"] = { state: "absent" }

  const userText = read(where.user)
  if (userText !== undefined) {
    const parsed = parse(userText)
    warnings.push(...parsed.warnings.map((message) => `${where.user}: ${message}`))
    if (parsed.enabled !== undefined) enabled = enabled && parsed.enabled
    if (parsed.showProfile !== undefined) showProfile = parsed.showProfile
    layers.push({ layer: "user", overlays: parsed.overlays })
  }
  const base = ModelProfile.fold(layers)

  const projectText = read(where.project)
  if (projectText !== undefined) {
    const parsed = parse(projectText)
    const digest = ProfileTrust.fingerprint(projectText, parsed.overlays)
    const trust = ProfileTrust.state(ProfileTrust.read(store), ProfileTrust.key(directory), digest)
    project = { state: trust, code: ProfileTrust.code(digest) }
    warnings.push(...parsed.warnings.map((message) => `${where.project}: ${message}`))
    if (trust === "trusted") {
      if (parsed.enabled !== undefined) enabled = enabled && parsed.enabled
      if (parsed.showProfile !== undefined) showProfile = parsed.showProfile
      layers.push({ layer: "project", overlays: parsed.overlays })
    } else {
      warnings.push(
        `${where.project}: ${trust === "changed" ? "changed since you approved it" : "not approved yet"}, so only temperature, topP and topK of existing profiles apply from it and the rest is ignored. Run /profiles status, then /profiles trust <code> to approve this exact file.`,
      )
      layers.push({ layer: "project", overlays: untrusted(parsed.overlays, new Set(base.map((profile) => profile.id))) })
    }
  }

  // A new profile with no pattern can never match; saying so beats a silent no-op.
  // (A built-in with no pattern, `open-model`, is a base that others extend, so it stays.)
  const builtinIDs = new Set(ProfileDefaults.builtin.map((overlay) => overlay.id))
  const usable = (list: ReadonlyArray<ModelProfile.Profile>, say: boolean) =>
    list.filter((profile) => {
      if (profile.match.length > 0 || builtinIDs.has(profile.id)) return true
      if (say) warnings.push(`${profile.id}: a new profile needs \`match\``)
      return false
    })
  const profiles = usable(ModelProfile.fold(layers), true)
  const loaded: Loaded = { profiles, base: usable(base, false), enabled, showProfile, warnings, project }
  cache.set(key, { stamp: now, loaded })
  return loaded
}

/**
 * The profile a model gets in a project, or undefined when profiles are switched off. Claude and GPT models are resolved
 * without the project file whatever it says.
 */
export function resolve(
  directory: string,
  model: ModelProfile.ModelIds,
  env: Record<string, string | undefined> = process.env,
): ModelProfile.Resolved | undefined {
  const loaded = load(directory, env)
  if (!loaded.enabled) return undefined
  return ModelProfile.resolve(ModelProfile.isProtected(model) ? loaded.base : loaded.profiles, model)
}

/**
 * `/profiles status` and `/profiles trust <code>`. Returns the text to show the user, or throws an Error whose message is
 * the refusal. Approval needs the code `status` showed, the first 16 characters of the file's fingerprint: a file that
 * was rewritten after the user read it does not match and is not approved by accident.
 */
export function command(input: {
  readonly directory: string
  readonly args: string
  /** What the session's model resolved to, for `status`. */
  readonly model?: ModelProfile.ModelIds
  readonly env?: Record<string, string | undefined>
}): string {
  const env = input.env ?? process.env
  const where = files(input.directory, env)
  const [verb, given] = input.args.trim().split(/\s+/)
  const text = read(where.project)
  if (verb === "trust") {
    if (text === undefined) throw new Error(`No ${where.project} to approve.`)
    const digest = ProfileTrust.fingerprint(text, parse(text).overlays)
    if (given === undefined || given === "") throw new Error("Run /profiles status first, read the project file, then /profiles trust <code> with the code it shows.")
    // A short prefix is the one an agent could pad the file to match, so it is refused even when it is the right start.
    if (!ProfileTrust.matches(given, digest))
      throw new Error("That code does not match the file as it is now (it may have changed since you read it, or the code is incomplete). Run /profiles status again.")
    ProfileTrust.approve(trustFile(env), input.directory, digest)
    return `Approved ${where.project} (${ProfileTrust.code(digest)}). It applies in full from the next request, except for Claude and GPT models.`
  }
  if (verb !== undefined && verb !== "" && verb !== "status") throw new Error("Usage: /profiles [status | trust <code>]")
  const loaded = load(input.directory, env)
  const resolved = input.model ? resolve(input.directory, input.model, env) : undefined
  const lines = [
    loaded.enabled ? "Profiles are on." : "Profiles are off (MOLLY_PROFILES=0 or enabled: false).",
    input.model ? `This session's model: ${resolved ? `${resolved.label} profile (${resolved.id}, from ${resolved.source}, pattern ${resolved.pattern})` : "no profile"}` : "",
    loaded.project.state === "absent"
      ? `No project file (${where.project}).`
      : `Project file ${where.project}: ${loaded.project.state === "trusted" ? "approved" : loaded.project.state === "changed" ? "changed since you approved it" : "not approved"}, code ${loaded.project.code}${loaded.project.state === "trusted" ? "" : `. To approve exactly this file: /profiles trust ${loaded.project.code}`}`,
    ...loaded.warnings.map((warning) => `warning: ${warning}`),
  ]
  return lines.filter(Boolean).join("\n")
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
    projectTrust: loaded.project.state,
    ...(loaded.project.code ? { projectCode: loaded.project.code } : {}),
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
