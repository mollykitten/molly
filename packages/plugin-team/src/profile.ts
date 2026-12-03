export * as ModelProfile from "./profile.js"

/**
 * Model profiles: what molly changes for a family of models, chosen by the model's id and nothing else.
 *
 * A profile can set request options, switch the edit tool format, hide tools, append a short prompt section after
 * `base.md`, and add repair rules for tool inputs. Everything here is pure data and pure functions, so the server
 * plugin, the tool policy, the Team panel and the tests all read the same answer.
 *
 * Resolution, in order:
 * 1. Layers are folded by profile id: built-in defaults, then the user's `~/.molly/profiles.json`, then the project's
 *    `.molly/profiles.json`. A later layer changes a profile field by field, or adds a new profile, or removes one.
 * 2. Every pattern of every profile is matched against the lowercased `providerID/id` and bare ids of the model. The
 *    profile with the most specific matching pattern wins; a tie goes to the profile defined later (so a user's own
 *    profile beats a built-in one).
 * 3. The winner is laid over its `extends` chain and over the neutral `fallback` profile, which sets nothing.
 */

export type EditFormat = "edit" | "patch"
export type Layer = "builtin" | "user" | "project"

/** Where a tool input is wrong in a way a rule can fix without asking the model again. */
export interface RepairRule {
  /** The tool id the rule applies to. There is no wildcard. */
  readonly tool: string
  /** Wrong key to right key. A key moves only when the right key is absent from the input. */
  readonly renameKeys?: Readonly<Record<string, string>>
  /** Input fields whose string value is one fenced code block: the fence lines are removed. Never file content fields. */
  readonly stripFence?: ReadonlyArray<string>
}

export interface Options {
  readonly temperature?: number
  readonly topP?: number
  readonly topK?: number
  /** A cap: it lowers the output limit the session computed and never raises it. */
  readonly maxTokens?: number
  /** Translated per provider (see `ModelProfileApply`); a provider with no known mapping ignores it. */
  readonly reasoningEffort?: "low" | "medium" | "high"
  /** Passed to the provider as they are, for keys that no portable option covers. */
  readonly providerOptions?: Readonly<Record<string, unknown>>
}

export interface Fields {
  /** Glob patterns; `*` is the only wildcard. Matched against lowercase `providerID/id` and bare model ids. */
  readonly match: ReadonlyArray<string>
  readonly label?: string
  /** Why these choices were made; shown next to the profile wherever it is listed. */
  readonly reason?: string
  /** A profile whose fields this one starts from. */
  readonly extends?: string
  readonly options?: Options
  /** Which of `edit`+`write` or `patch` the model is given. Absent: the stock policy decides. */
  readonly editFormat?: EditFormat
  readonly hideTools?: ReadonlyArray<string>
  /** Appended after `base.md` as its own system part; it never replaces anything. */
  readonly prompt?: string
  readonly repair?: ReadonlyArray<RepairRule>
  /** Fields that are a guess, not a known behavior of the model. The bench is what turns a guess into a fact. */
  readonly guesses?: ReadonlyArray<string>
}

export interface Profile extends Fields {
  readonly id: string
  /** The last layer that defined or changed it. */
  readonly source: Layer
}

/** What a layer says about one profile. Fields left out keep the earlier layer's value. */
export interface Overlay extends Partial<Fields> {
  readonly id: string
  /** Remove the profile: models it matched go to the next best match. */
  readonly disabled?: boolean
}

export interface Resolved {
  readonly id: string
  readonly label: string
  readonly source: Layer
  /** The pattern that matched and decided the choice. */
  readonly pattern: string
  readonly options: Options
  readonly editFormat?: EditFormat
  readonly hideTools: ReadonlyArray<string>
  readonly prompt?: string
  readonly repair: ReadonlyArray<RepairRule>
  readonly guesses: ReadonlyArray<string>
  readonly reason?: string
}

export const FALLBACK_ID = "fallback"

export interface ModelIds {
  readonly providerID: string
  readonly id: string
  readonly modelID?: string
}

/** The strings a pattern is matched against, lowercase and without repeats. */
export function candidates(model: ModelIds): ReadonlyArray<string> {
  return [
    ...new Set(
      [`${model.providerID}/${model.id}`, model.id, model.modelID, model.modelID && `${model.providerID}/${model.modelID}`]
        .filter((item): item is string => typeof item === "string" && item !== "")
        .map((item) => item.toLowerCase()),
    ),
  ]
}

export function globMatch(pattern: string, text: string): boolean {
  const source = pattern
    .toLowerCase()
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*")
  return new RegExp(`^${source}$`).test(text.toLowerCase())
}

/** How specific a pattern is: its literal characters. `*` is 0; `*kimi-k3*` beats `*kimi*`. */
export const specificity = (pattern: string) => pattern.replaceAll("*", "").length

/** Folds layers by id. Within a profile, a later layer's field replaces an earlier one's, and `options` merge key by key. */
export function fold(layers: ReadonlyArray<{ readonly layer: Layer; readonly overlays: ReadonlyArray<Overlay> }>): Profile[] {
  const byID = new Map<string, Profile>()
  for (const { layer, overlays } of layers) {
    for (const overlay of overlays) {
      if (overlay.disabled) {
        // The fallback is the floor of every resolution; it can be changed but not removed.
        if (overlay.id !== FALLBACK_ID) byID.delete(overlay.id)
        continue
      }
      const { disabled: _disabled, ...fields } = overlay
      const before = byID.get(overlay.id)
      const defined = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<Fields> & {
        id: string
      }
      const options = before?.options || defined.options ? mergeOptions(before?.options, defined.options) : undefined
      // Deleted and re-added, so the profile moves to the end: among equals, the latest definition wins.
      byID.delete(overlay.id)
      byID.set(overlay.id, {
        match: [],
        ...before,
        ...defined,
        ...(options ? { options } : {}),
        id: overlay.id,
        source: layer,
      })
    }
  }
  return [...byID.values()]
}

function mergeOptions(base: Options | undefined, over: Options | undefined): Options {
  const providerOptions = base?.providerOptions || over?.providerOptions ? { ...base?.providerOptions, ...over?.providerOptions } : undefined
  return { ...base, ...over, ...(providerOptions ? { providerOptions } : {}) }
}

/** The most specific profile whose pattern matches the model, with the pattern that decided it. */
export function select(
  profiles: ReadonlyArray<Profile>,
  model: ModelIds,
): { readonly profile: Profile; readonly pattern: string } | undefined {
  const texts = candidates(model)
  let best: { profile: Profile; pattern: string; score: number } | undefined
  for (const profile of profiles) {
    for (const pattern of profile.match) {
      if (!texts.some((text) => globMatch(pattern, text))) continue
      const score = specificity(pattern)
      // `>=`: profiles come in definition order, so on a tie the later one replaces the earlier.
      if (!best || score >= best.score) best = { profile, pattern, score }
    }
  }
  return best && { profile: best.profile, pattern: best.pattern }
}

/** The profile laid over its `extends` chain and the fallback. */
export function resolve(profiles: ReadonlyArray<Profile>, model: ModelIds): Resolved | undefined {
  const chosen = select(profiles, model)
  if (!chosen) return undefined
  const byID = new Map(profiles.map((profile) => [profile.id, profile]))
  const chain: Profile[] = []
  for (let next: Profile | undefined = chosen.profile; next && !chain.includes(next); next = next.extends ? byID.get(next.extends) : undefined)
    chain.unshift(next)
  const floor = byID.get(FALLBACK_ID)
  const all = floor && !chain.includes(floor) ? [floor, ...chain] : chain

  let options: Options = {}
  let editFormat: EditFormat | undefined
  let prompt: string | undefined
  const hide = new Set<string>()
  const repair: RepairRule[] = []
  const guesses = new Set<string>()
  for (const item of all) {
    options = mergeOptions(options, item.options)
    editFormat = item.editFormat ?? editFormat
    prompt = item.prompt ?? prompt
    for (const tool of item.hideTools ?? []) hide.add(tool)
    repair.push(...(item.repair ?? []))
    for (const guess of item.guesses ?? []) guesses.add(guess)
  }
  return {
    id: chosen.profile.id,
    label: chosen.profile.label ?? chosen.profile.id,
    source: chosen.profile.source,
    pattern: chosen.pattern,
    options,
    ...(editFormat ? { editFormat } : {}),
    hideTools: [...hide],
    ...(prompt ? { prompt } : {}),
    repair,
    guesses: [...guesses],
    ...(chosen.profile.reason ? { reason: chosen.profile.reason } : {}),
  }
}

/** True when a resolved profile changes nothing: no options, no format, no hidden tools, no prompt, no repair. */
export const isNeutral = (resolved: Resolved) =>
  Object.keys(resolved.options).length === 0 &&
  resolved.editFormat === undefined &&
  resolved.hideTools.length === 0 &&
  resolved.prompt === undefined &&
  resolved.repair.length === 0

/**
 * Claude and GPT model ids. A project file can never change what these models get: a cloned repository must not be able
 * to rewrite the prompt or tools of the models molly leaves untouched on purpose. (GPT-OSS is an open model and is not
 * protected.)
 */
export function isProtected(model: ModelIds): boolean {
  const texts = candidates(model)
  return texts.some((text) => globMatch("*claude*", text)) || texts.some((text) => globMatch("*gpt*", text) && !globMatch("*gpt-oss*", text))
}
