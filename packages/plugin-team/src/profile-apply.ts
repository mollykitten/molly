export * as ProfileApply from "./profile-apply.js"

import type { ModelProfile } from "./profile.js"

/** Marks a system part a profile added, so it is added once and a prompt dump can say which profile it was. */
export const MARK = "molly"

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const normalize = (key: string) => key.replaceAll("_", "").toLowerCase()

/** Names a user's own model or variant settings may use for each option, normalized. */
const ALIASES: Readonly<Record<string, ReadonlyArray<string>>> = {
  temperature: ["temperature"],
  topP: ["topp"],
  topK: ["topk"],
  maxTokens: ["maxtokens", "maxoutputtokens", "maxcompletiontokens"],
  reasoningEffort: ["reasoningeffort", "reasoning", "effort", "thinking"],
}

/** The option names that a model's own settings (and the selected variant's) already set, normalized. */
export function lockedKeys(...settings: ReadonlyArray<Record<string, unknown> | undefined>): ReadonlySet<string> {
  return new Set(settings.flatMap((item) => (item ? Object.keys(item).map(normalize) : [])))
}

/** What a model, a variant, an agent or a provider can say about a request: its `settings` and its raw `body`. */
export interface RequestSource {
  readonly settings?: Record<string, unknown> | undefined
  readonly body?: Record<string, unknown> | undefined
}

/**
 * Every place the user can already have chosen a sampling option: model, selected variant, agent request and provider.
 * (A body key is spelled as the wire spells it, such as `top_p`; names are compared without case and underscores.)
 */
export const lockedFromSources = (...sources: ReadonlyArray<RequestSource | undefined>): ReadonlySet<string> =>
  lockedKeys(...sources.flatMap((source) => [source?.settings, source?.body]))

export interface OptionContext {
  readonly providerID: string
  /** Keys the user's model or variant settings already set (`lockedKeys`). They win over the profile. */
  readonly locked: ReadonlySet<string>
  /** `capabilities.temperature === false`: the model takes no sampling parameters. */
  readonly noSampling: boolean
}

export interface OptionReport {
  readonly applied: ReadonlyArray<string>
  readonly skipped: ReadonlyArray<string>
}

/**
 * Lays a profile's options over a request's options, in place. A profile fills gaps and never wins over a choice made
 * somewhere else: a key the request already has, a key the user's model or variant settings set, or a sampling
 * parameter the model does not accept all stay as they are. `maxTokens` only ever lowers the output limit.
 */
export function applyOptions(target: Record<string, unknown>, options: ModelProfile.Options, ctx: OptionContext): OptionReport {
  const applied: string[] = []
  const skipped: string[] = []
  const free = (name: string, ...also: string[]) =>
    target[name] === undefined && ![name, ...also].some((key) => ctx.locked.has(normalize(key)))
  const lockedByUser = (name: keyof typeof ALIASES) => (ALIASES[name] ?? []).some((key) => ctx.locked.has(key))

  const sampling = (name: "temperature" | "topP" | "topK") => {
    const value = options[name]
    if (value === undefined) return
    if (ctx.noSampling || lockedByUser(name) || target[name] !== undefined) skipped.push(name)
    else {
      target[name] = value
      applied.push(name)
    }
  }
  sampling("temperature")
  sampling("topP")
  sampling("topK")

  if (options.maxTokens !== undefined) {
    if (lockedByUser("maxTokens")) skipped.push("maxTokens")
    else {
      const current = target.maxTokens
      const next = typeof current === "number" ? Math.min(current, options.maxTokens) : options.maxTokens
      if (next !== current) {
        target.maxTokens = next
        applied.push("maxTokens")
      }
    }
  }

  if (options.reasoningEffort !== undefined) {
    // GUESS: the only provider whose option shape is certain from this repository's own types is OpenRouter's
    // (`reasoning.effort`, see packages/ai/src/providers/openrouter.ts). Others have no mapping and are left alone.
    const existing = isRecord(target.reasoning) ? target.reasoning : undefined
    if (ctx.providerID !== "openrouter") skipped.push("reasoningEffort")
    else if (lockedByUser("reasoningEffort") || existing?.effort !== undefined) skipped.push("reasoningEffort")
    else {
      target.reasoning = { ...existing, effort: options.reasoningEffort }
      applied.push("reasoningEffort")
    }
  }

  for (const [key, value] of Object.entries(options.providerOptions ?? {})) {
    if (free(key)) {
      target[key] = value
      applied.push(key)
    } else skipped.push(key)
  }
  return { applied, skipped }
}

interface TextPart {
  readonly text: string
  readonly metadata?: Record<string, unknown>
}

/** The profile id a system part was added for, when it was. */
export const markedProfile = (part: TextPart): string | undefined => {
  const mark = part.metadata?.[MARK]
  return isRecord(mark) && typeof mark.profile === "string" ? mark.profile : undefined
}

/**
 * Adds the profile's prompt section as its own system part right after the first one (`base.md`), once. It never
 * edits another part's text. Returns whether it added the part: false when the profile has no section or a profile
 * section is already there.
 */
export function appendSection<P extends TextPart & { readonly type: "text" }>(system: P[], resolved: ModelProfile.Resolved): boolean {
  const text = resolved.prompt?.trim()
  if (!text || system.length === 0 || system.some((part) => markedProfile(part) !== undefined)) return false
  system.splice(1, 0, { type: "text", text, metadata: { [MARK]: { profile: resolved.id } } } as unknown as P)
  return true
}

/** Removes the named tools from a context's tool table. Returns the names that were there. */
export function hideTools(tools: Record<string, unknown>, names: ReadonlyArray<string>): string[] {
  const removed: string[] = []
  for (const name of names) {
    if (!Object.hasOwn(tools, name)) continue
    delete tools[name]
    removed.push(name)
  }
  return removed
}
