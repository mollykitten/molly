import type { MollyModels } from "@opencode/schema/molly-models"
import type { MollyReview } from "@opencode/schema/molly-review"

// View models of Settings → Models. Pure: they take the server's answer (`MollyModels.View`) and what the window knows
// (the connected models, the Claude Agent integration) and return the lines the page draws, so the same markup runs on
// the server (`models-data.ts`) and on the Lab's fixtures, and the rules below are tested without a screen.

/**
 * Whether the Claude Agent provider is usable and who pays for it. `connected` and `signedIn` come from the integration
 * and its connection status; `billing` is the server's own claim (`claude/billing.ts` puts it in the integration's
 * metadata) and is null until the server knows.
 */
export type ClaudeAgent = {
  connected: boolean
  signedIn: boolean
  billing: "subscription" | "api" | null
}

/**
 * What the Claude Agent integration says, as the page needs it. The login is `claude auth login` in the user's terminal;
 * the server records only that it was chosen (a connection) and the latest check of `claude` (its `status`, a problem or
 * nothing). Billing is the server's claim from `claude/billing.ts` and is absent until it knows.
 */
export function claudeFromIntegration(
  integration:
    | {
        readonly metadata?: { readonly billing?: unknown }
        readonly connections: readonly { readonly type: string; readonly status?: unknown }[]
      }
    | undefined,
): ClaudeAgent {
  const accounts = integration?.connections.filter((connection) => connection.type === "credential") ?? []
  const billing = integration?.metadata?.billing

  return {
    connected: accounts.length > 0,
    signedIn: accounts.length > 0 && !accounts[0]!.status,
    billing: billing === "subscription" || billing === "api" ? billing : null,
  }
}

/** The brain's agent id; the page calls it "brain". */
export const BRAIN = "molly"

const ROLE_ORDER = [BRAIN, "scout", "researcher", "implementer", "verifier", "code-reviewer", "advisor"] as const

/** The Claude Agent models offered for each slot while the provider is connected and signed in. */
export const CLAUDE_OFFERS: Readonly<Partial<Record<MollyModels.Slot, readonly string[]>>> = {
  fast: ["claude-agent/haiku"],
  standard: ["claude-agent/sonnet"],
}

export const isClaudeAgent = (model: string | null | undefined) => !!model && model.startsWith("claude-agent/")

/** A model a picker offers. `note` is the billing claim, present only when the server knows who pays. */
export type ModelOption = {
  value: string
  label: string
  note?: "subscription" | "api"
}

/**
 * The billing note of a Claude Agent model: "subscription" only when `billing.ts` said so, "api" when it said that,
 * nothing before the first login check. Never a claim the server did not make.
 */
export function billingNote(claude: ClaudeAgent | undefined): ModelOption["note"] {
  if (!claude || !claude.connected || !claude.signedIn) return undefined

  return claude.billing ?? undefined
}

/** The connected models as options, the label the model's own name with its provider before it. */
export function modelOptions(
  models: readonly { value: string; label: string }[],
  claude: ClaudeAgent | undefined,
): ModelOption[] {
  const note = billingNote(claude)

  return models.map((model) => (isClaudeAgent(model.value) && note ? { ...model, note } : model))
}

/**
 * What a slot's picker offers: the Claude Agent models first (fast and standard, only while the provider is connected
 * and signed in, because a model that cannot run must not be offered), then every connected model. A model is listed once.
 */
export function slotOptions(
  slot: MollyModels.Slot,
  models: readonly ModelOption[],
  claude: ClaudeAgent | undefined,
): ModelOption[] {
  const ready = !!claude?.connected && !!claude.signedIn
  const note = billingNote(claude)

  const offers: ModelOption[] = []

  for (const value of ready ? (CLAUDE_OFFERS[slot] ?? []) : []) {
    const offer: ModelOption = { value, label: value }

    if (note) offer.note = note
    offers.push(offer)
  }

  const seen = new Set(offers.map((item) => item.value))
  const rest = models.filter((item) => !seen.has(item.value) && !(isClaudeAgent(item.value) && !ready))

  return [...offers, ...rest]
}

export type RoleLine = {
  id: string
  chatgpt: string | null
  /** The name shown: "brain" for the brain, else the id. */
  name: string
  kind: MollyModels.Role["kind"]
  slot: MollyModels.Slot | null
  model: string | null
  source: MollyModels.Source
  available: boolean
  global: string | null
  project: string | null
  /** The config layer that decides the role's model: the project's wins over the user's. */
  layer: MollyModels.Layer | null
  /** The config names a model and the role runs another: an agent file overrides it. */
  overridden: boolean
}

export function roleLines(roles: readonly MollyModels.Role[]): RoleLine[] {
  const rank = (id: string) => {
    const at = ROLE_ORDER.findIndex((item) => item === id)

    return at === -1 ? ROLE_ORDER.length : at
  }

  return roles
    .toSorted((a, b) => rank(a.id) - rank(b.id))
    .map((role) => {
      const layer = role.project !== null ? "project" : role.global !== null ? "global" : null
      const named = role.project ?? role.global

      return {
        id: role.id,
        chatgpt: role.chatgpt ?? null,
        name: role.id === BRAIN ? "brain" : role.id,
        kind: role.kind,
        slot: role.slot,
        model: role.model,
        source: role.source,
        available: role.available,
        global: role.global,
        project: role.project,
        layer,
        // The brain's model is the session's, so a config value is only its default: nothing to compare.
        overridden: role.id !== BRAIN && named !== null && role.model !== null && role.model !== named,
      }
    })
}

export type SlotLine = {
  slot: MollyModels.Slot
  /** The roles that ask for this slot, by name. */
  roles: string[]
  defaults: readonly string[]
  override: string | null
  effective: string | null
  options: ModelOption[]
  /** The billing note when the effective model is a Claude Agent one. */
  note: ModelOption["note"]
}

export function slotLines(
  slots: readonly MollyModels.SlotRow[],
  roles: readonly RoleLine[],
  models: readonly ModelOption[],
  claude: ClaudeAgent | undefined,
): SlotLine[] {
  return slots.map((row) => ({
    slot: row.slot,
    roles: roles.flatMap((role) => (role.slot === row.slot ? [role.name] : [])),
    defaults: row.defaults,
    override: row.override,
    effective: row.effective,
    options: slotOptions(row.slot, models, claude),
    note: isClaudeAgent(row.effective) ? billingNote(claude) : undefined,
  }))
}

/** A path with the user's home written as `~`, for display. */
export function tilde(path: string, home: string): string {
  if (!home) return path

  if (path === home) return "~"

  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}

/** "$2", "$0.50", "$12.34": whole dollars without cents, otherwise two decimals. */
export function money(value: number): string {
  const text = value.toFixed(2)

  return `$${text.endsWith(".00") ? text.slice(0, -3) : text}`
}

export type CapLine = {
  scope: MollyModels.CapScope
  global: number | null
  project: number | null
  effective: number | null
  spent: number | null
  /** The project's cap is lower than the user's: it is the one in force. */
  lowered: boolean
  /** The project can only lower a cap; null when the user has none and any amount is a new cap. */
  ceiling: number | null
}

const CAP_ORDER: readonly MollyModels.CapScope[] = ["session", "day", "month"]

export function capLines(caps: readonly MollyModels.Cap[]): CapLine[] {
  return CAP_ORDER.flatMap((scope) => {
    const cap = caps.find((item) => item.scope === scope)

    if (!cap) return []

    return [
      {
        scope,
        global: cap.global,
        project: cap.project,
        effective: cap.effective,
        spent: cap.spent,
        lowered: cap.project !== null && cap.global !== null && cap.project < cap.global,
        ceiling: cap.global,
      },
    ]
  })
}

export type CapEdit =
  | { ok: true; amount: number | null }
  | { ok: false; reason: "number" | "widen" }

/**
 * A cap typed into a cell. Empty clears the cap. A project cap above the user's own is refused here and again by the
 * server: a project can only lower a cap, so the page never offers the write.
 */
export function parseCap(text: string, layer: MollyModels.Layer, ceiling: number | null): CapEdit {
  const raw = text.trim().replace(/^\$/, "").replace(",", ".")

  if (raw === "") return { ok: true, amount: null }

  const amount = Number(raw)

  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, reason: "number" }

  // Cents are the smallest amount a cap can be.
  const rounded = Math.round(amount * 100) / 100

  if (layer === "project" && ceiling !== null && rounded > ceiling) return { ok: false, reason: "widen" }

  return { ok: true, amount: rounded }
}

export type ProfileSet = { key: string; value: string; guess: boolean }

export type ProfileLine = {
  id: string
  label: string
  source: MollyModels.Profiles["rows"][number]["source"]
  /** The model patterns the profile matches, as written. */
  matches: string
  sets: ProfileSet[]
}

/** What a profile sets, in the order the reader looks for it. A field in the profile's `guesses` is marked. */
export function profileSets(row: MollyModels.ProfileRow): ProfileSet[] {
  const guessed = (key: string) => row.guesses.includes(key)
  const sets: ProfileSet[] = []

  const option = (key: string, value: number | string | null) => {
    if (value !== null) sets.push({ key, value: String(value), guess: guessed("options") })
  }

  option("temperature", row.temperature)
  option("topP", row.topP)
  option("topK", row.topK)
  option("maxTokens", row.maxTokens)
  option("reasoningEffort", row.reasoningEffort)

  if (row.editFormat !== null) sets.push({ key: "editFormat", value: row.editFormat, guess: guessed("editFormat") })

  if (row.hideTools.length > 0) sets.push({ key: "hideTools", value: row.hideTools.join(", "), guess: guessed("hideTools") })

  if (row.hasPrompt) sets.push({ key: "prompt", value: "", guess: guessed("prompt") })

  if (row.repairRules > 0) sets.push({ key: "repair", value: String(row.repairRules), guess: guessed("repair") })

  return sets
}

export function profileLines(profiles: MollyModels.Profiles): ProfileLine[] {
  return profiles.rows.map((row) => ({
    id: row.id,
    label: row.label,
    source: row.source,
    matches: row.match.join(", "),
    sets: profileSets(row),
  }))
}

export type TrustLine = {
  state: MollyModels.Profiles["projectTrust"]
  /** `/profiles trust <code>` for a file that waits for approval; the page shows it and never runs it. */
  command: string | null
}

export function trustLine(profiles: MollyModels.Profiles): TrustLine {
  const waiting = profiles.projectTrust === "unapproved" || profiles.projectTrust === "changed"

  return {
    state: profiles.projectTrust,
    command: waiting && profiles.projectCode ? `/profiles trust ${profiles.projectCode}` : null,
  }
}

/**
 * The hint at the top of the page: which line to show while OpenRouter, where Molly's defaults run, is not connected. The
 * server says where the models come from now (`setup.provider`); the lines are the window's own, so they follow its language.
 * The line follows what the pickers can actually offer: with no model at all it says so, with some it speaks only of what one
 * key adds (a line that says "no models" above a table full of them is wrong). Nothing once OpenRouter is connected, and
 * nothing from a server that does not say.
 */
export function setupHint(view: MollyModels.View, models: number): "none" | "claude" | "other" | undefined {
  const provider = view.setup?.provider

  if (!provider || provider === "openrouter") return undefined

  if (models === 0) return "none"

  return provider === "claude-agent" ? "claude" : "other"
}

/** The actions the page calls. A write answers with the new view, so the page never edits its own copy. */
export type ModelsActions = {
  setChatGPT: (role: string, id: string | null) => void
  setRole: (layer: MollyModels.Layer, role: string, model: string | null) => void
  setSlot: (slot: MollyModels.Slot, model: string | null) => void
  setRouting: (patch: MollyModels.RoutingPatch) => void
  setCap: (layer: MollyModels.Layer, scope: MollyModels.CapScope, amount: number | null) => void
  openFile: (file: "global" | "project" | "routing" | "slots" | "profiles" | "projectProfiles") => void
  setProject: (key: string) => void
  /** Takes the person to the Providers page with OpenRouter's key form open. */
  connectOpenRouter: () => void
}

export const noModelsActions: ModelsActions = {
  setChatGPT() {},
  setRole() {},
  setSlot() {},
  setRouting() {},
  setCap() {},
  openFile() {},
  setProject() {},
  connectOpenRouter() {},
}

/** The background review of pull requests, as the page edits it (`molly.git`'s review settings). */
export type ReviewSettingsProps = {
  view: MollyReview.SettingsView
  set: (patch: { enabled?: boolean; model?: string | null; maxCost?: number }) => void
}

export type ModelsProps = {
  /** Absent on a server without the review: the page then has no section for it. */
  review?: ReviewSettingsProps
  view: MollyModels.View
  /** Every connected model, `providerID/modelID`, for the pickers. */
  models: readonly ModelOption[]
  claude?: ClaudeAgent
  busy?: boolean
  canOpen?: boolean
  /** The projects the window knows, and the one the page is about; empty when there is none (then nothing is project-scoped). */
  projects: readonly { key: string; name: string }[]
  project: string
  error?: string
  actions: ModelsActions
}
