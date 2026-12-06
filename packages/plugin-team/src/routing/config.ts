export * as RoutingConfig from "./config.js"

import { Option, Schema } from "effect"

/** Global settings, under `MOLLY_HOME` (`~/.molly/routing/settings.json`). */
export const GLOBAL_FILE = "settings.json"
/** Project settings, read from the project directory. They can only narrow the global ones (see `merge`). */
export const PROJECT_FILE = ".molly/routing.json"

/** The kinds of request a route can serve. `generate` covers the sandbox classifier's model step and other aux calls. */
export const KINDS = ["title", "compaction", "generate"] as const
export type Kind = (typeof KINDS)[number]

export const SCOPES = ["session", "day", "month"] as const
export type Scope = (typeof SCOPES)[number]

/**
 * Spend warnings on by default, in dollars: a scope with no cap of the user's gets a notice (the header turns amber, once a
 * window a row in the transcript) when its spend passes these. They never stop a call; a hard cap is the user's own option
 * (`caps`, `MOLLY_CAP_*`). Sized for the OpenRouter defaults of `TeamModels`: a long session on Kimi K3.1 Pro costs a few
 * dollars, so $5 is "this one is getting long" and $20 in a day is "more than a usual day". There is no default for the month.
 */
export const DEFAULT_WARN_ABOVE: Caps = { session: 5, day: 20 }

export const DEFAULT_WARN_AT = 0.8
export const DEFAULT_JUDGE_FAILURES = 2
export const DEFAULT_TOOL_FAILURES = 5

/** `provider/model`. The provider is everything before the first slash, the model id may contain more slashes. */
export interface Ref {
  readonly providerID: string
  readonly id: string
}

export function parseRef(text: string): Ref | undefined {
  const value = text.trim()
  const slash = value.indexOf("/")
  if (slash <= 0 || slash === value.length - 1) return undefined
  return { providerID: value.slice(0, slash), id: value.slice(slash + 1) }
}

export const refText = (ref: Ref) => `${ref.providerID}/${ref.id}`

export interface Caps {
  readonly session?: number
  readonly day?: number
  readonly month?: number
}

export interface Config {
  /** A cheap model for routine requests, used by every kind without a route of its own. */
  readonly cheap?: Ref
  /** A model per kind. A kind with neither this nor `cheap` is not routed. */
  readonly routes: Partial<Record<Kind, Ref>>
  /** Kinds switched off, for a project that does not want routing. */
  readonly off: ReadonlyArray<Kind>
  readonly escalation: {
    /** The stronger model the next main turn offers to switch to. */
    readonly model?: Ref
    readonly judgeFailures: number
    readonly toolFailures: number
    /** Switches without asking. Only the global file can set this. */
    readonly auto: boolean
  }
  readonly caps: Caps
  /** Where a scope with no cap warns instead, never stopping anything: `DEFAULT_WARN_ABOVE` for the scopes without a cap. */
  readonly warnAbove: Caps
  /** Fraction of a cap at which the header warns. */
  readonly warnAt: number
  /** Models a project file may name. Only the global file sets this. */
  readonly allow: ReadonlyArray<Ref>
}

export const DEFAULTS: Config = {
  routes: {},
  off: [],
  escalation: { judgeFailures: DEFAULT_JUDGE_FAILURES, toolFailures: DEFAULT_TOOL_FAILURES, auto: false },
  caps: {},
  warnAbove: DEFAULT_WARN_ABOVE,
  warnAt: DEFAULT_WARN_AT,
  allow: [],
}

const Money = Schema.optionalKey(Schema.Number)
const Raw = Schema.Struct({
  cheap: Schema.optionalKey(Schema.String),
  routes: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  off: Schema.optionalKey(Schema.Array(Schema.String)),
  escalation: Schema.optionalKey(
    Schema.Struct({
      model: Schema.optionalKey(Schema.String),
      judgeFailures: Schema.optionalKey(Schema.Number),
      toolFailures: Schema.optionalKey(Schema.Number),
      auto: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  caps: Schema.optionalKey(Schema.Struct({ session: Money, day: Money, month: Money })),
  warnAt: Schema.optionalKey(Schema.Number),
  allow: Schema.optionalKey(Schema.Array(Schema.String)),
})
const decodeRaw = Schema.decodeUnknownOption(Schema.fromJsonString(Raw))

/** One settings file, with every field optional. */
export interface Layer {
  readonly cheap?: Ref
  readonly routes?: Config["routes"]
  readonly off?: ReadonlyArray<Kind>
  readonly escalation?: {
    readonly model?: Ref
    readonly judgeFailures?: number
    readonly toolFailures?: number
    readonly auto?: boolean
  }
  readonly caps?: Caps
  readonly warnAt?: number
  readonly allow?: ReadonlyArray<Ref>
}

const isKind = (value: string): value is Kind => (KINDS as readonly string[]).includes(value)
const count = (value: number | undefined, max: number) =>
  value !== undefined && Number.isFinite(value) ? Math.min(max, Math.max(1, Math.floor(value))) : undefined
/** A cap is a positive amount of dollars. Zero, negative and non-finite amounts are not caps. */
const amount = (value: number | undefined) => (value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined)

/** One settings file. An unreadable file is ignored with a reason, never half-applied. */
export function parse(text: string): { readonly value: Layer; readonly warning?: string } {
  const raw = Option.getOrUndefined(decodeRaw(text))
  if (raw === undefined) return { value: {}, warning: "not valid routing settings (expected cheap, routes, escalation, caps)" }
  const bad: string[] = []
  const ref = (label: string, text: string | undefined): Ref | undefined => {
    if (text === undefined) return undefined
    const parsed = parseRef(text)
    if (parsed === undefined) bad.push(`${label}: "${text}" is not provider/model`)
    return parsed
  }
  const routes: Record<string, Ref> = {}
  for (const [kind, model] of Object.entries(raw.routes ?? {})) {
    if (!isKind(kind)) {
      bad.push(`routes.${kind}: unknown kind (use ${KINDS.join(", ")})`)
      continue
    }
    const parsed = ref(`routes.${kind}`, model)
    if (parsed) routes[kind] = parsed
  }
  const cheap = ref("cheap", raw.cheap)
  const model = ref("escalation.model", raw.escalation?.model)
  const caps: { session?: number; day?: number; month?: number } = {}
  for (const scope of SCOPES) {
    const value = amount(raw.caps?.[scope])
    if (value !== undefined) caps[scope] = value
    else if (raw.caps?.[scope] !== undefined) bad.push(`caps.${scope}: must be a positive number of dollars`)
  }
  const allow = (raw.allow ?? []).flatMap((item) => {
    const parsed = ref("allow", item)
    return parsed ? [parsed] : []
  })
  const judgeFailures = count(raw.escalation?.judgeFailures, 10)
  const toolFailures = count(raw.escalation?.toolFailures, 50)
  const warnAt = raw.warnAt !== undefined && raw.warnAt > 0 && raw.warnAt < 1 ? raw.warnAt : undefined
  const escalation = {
    ...(model ? { model } : {}),
    ...(judgeFailures !== undefined ? { judgeFailures } : {}),
    ...(toolFailures !== undefined ? { toolFailures } : {}),
    ...(raw.escalation?.auto !== undefined ? { auto: raw.escalation.auto } : {}),
  }
  const value: Layer = {
    ...(cheap ? { cheap } : {}),
    ...(Object.keys(routes).length > 0 ? { routes } : {}),
    ...(raw.off ? { off: raw.off.filter(isKind) } : {}),
    ...(Object.keys(escalation).length > 0 ? { escalation } : {}),
    ...(Object.keys(caps).length > 0 ? { caps } : {}),
    ...(warnAt !== undefined ? { warnAt } : {}),
    ...(allow.length > 0 ? { allow } : {}),
  }
  return bad.length === 0 ? { value } : { value, warning: bad.join("; ") }
}

/** `MOLLY_CAP_SESSION`, `MOLLY_CAP_DAY` and `MOLLY_CAP_MONTH`, in dollars. Environment is the user's, like the global file. */
export function fromEnv(env: Record<string, string | undefined>): Layer {
  const caps: { session?: number; day?: number; month?: number } = {}
  for (const scope of SCOPES) {
    const value = amount(Number.parseFloat(env[`MOLLY_CAP_${scope.toUpperCase()}`] ?? ""))
    if (value !== undefined) caps[scope] = value
  }
  return Object.keys(caps).length > 0 ? { caps } : {}
}

const sameRef = (a: Ref, b: Ref) => a.providerID === b.providerID && a.id === b.id

/**
 * The effective settings. The global file (and the environment) is the user's own and decides everything. A project
 * file is code that came with the repository, so it can only narrow what the user set:
 * - a cap is `min(global, project)`, never higher, and a project may add a cap where the global file has none;
 * - it can switch kinds off, and raise the failure counts so escalation is offered less often, never more often;
 * - it can pick a model only when the global file lists that model in `allow` or already uses it, so a repository
 *   cannot redirect the user's conversation to a model of its own choosing;
 * - it can never set `auto`, `allow` or `warnAt`.
 */
export function merge(global: Layer, project: Layer = {}): Config {
  const known = [
    ...(global.allow ?? []),
    ...(global.cheap ? [global.cheap] : []),
    ...Object.values(global.routes ?? {}),
    ...(global.escalation?.model ? [global.escalation.model] : []),
  ]
  const permitted = (ref: Ref | undefined) => (ref && known.some((item) => sameRef(item, ref)) ? ref : undefined)
  const cheap = permitted(project.cheap) ?? global.cheap
  const routes: Partial<Record<Kind, Ref>> = { ...(global.routes ?? {}) }
  for (const kind of KINDS) {
    const picked = permitted(project.routes?.[kind])
    if (picked) routes[kind] = picked
  }
  const model = permitted(project.escalation?.model) ?? global.escalation?.model
  const caps: { session?: number; day?: number; month?: number } = {}
  for (const scope of SCOPES) {
    const a = global.caps?.[scope]
    const b = project.caps?.[scope]
    const value = a === undefined ? b : b === undefined ? a : Math.min(a, b)
    if (value !== undefined) caps[scope] = value
  }
  // A scope with a cap warns at the cap (`warnAt`); only a scope without one gets the default warning amount.
  const warnAbove: { session?: number; day?: number; month?: number } = {}
  for (const scope of SCOPES) if (caps[scope] === undefined && DEFAULT_WARN_ABOVE[scope] !== undefined) warnAbove[scope] = DEFAULT_WARN_ABOVE[scope]
  const judgeFailures = Math.max(
    global.escalation?.judgeFailures ?? DEFAULT_JUDGE_FAILURES,
    project.escalation?.judgeFailures ?? 0,
  )
  const toolFailures = Math.max(
    global.escalation?.toolFailures ?? DEFAULT_TOOL_FAILURES,
    project.escalation?.toolFailures ?? 0,
  )
  return {
    ...(cheap ? { cheap } : {}),
    routes,
    off: [...new Set([...(global.off ?? []), ...(project.off ?? [])])],
    escalation: { ...(model ? { model } : {}), judgeFailures, toolFailures, auto: global.escalation?.auto ?? false },
    caps,
    warnAbove,
    warnAt: global.warnAt ?? DEFAULT_WARN_AT,
    allow: global.allow ?? [],
  }
}
