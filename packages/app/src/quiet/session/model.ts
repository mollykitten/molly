// View models of the Quiet session view (screens 06 and 07). The components render these; the adapter builds them from
// upstream messages, tools and requests, and the fixture from the mockups' sample content.

export type Tone = "muted" | "accent" | "del"

/** A run of text with an optional tone, e.g. `+6` in the accent color. */
export type Segment = string | { text: string; tone: Tone }

export type QuietActionRow = { label: string; detail: readonly Segment[] }

export type QuietDiffLine = { kind: "ctx" | "add" | "del"; text: string }

/** What an answer to the plan card came to: the request was answered, or the reason it was not (shown on the card). */
export type QuietPlanOutcome = { ok: true } | { ok: false; error: string }

/**
 * The agent's plan, waiting for approval: the markdown to read and three answers. Approving first puts the session in the
 * mode of the button, and only then answers the request; "Keep planning" answers with the user's edits, if any.
 */
export type QuietPlanModel = {
  /** The request's id: a new request is a new card, with the edits field closed and empty. */
  id: string
  text: string
  /** True while an answer to this request is in flight: every answer waits, so a second one cannot change the mode under the first. */
  responding: boolean
  acceptEdits: { label: string; onSelect: () => Promise<QuietPlanOutcome> }
  manual: { label: string; onSelect: () => Promise<QuietPlanOutcome> }
  keep: {
    label: string
    placeholder: string
    send: string
    onSend: (feedback: string) => Promise<QuietPlanOutcome>
  }
}

export type QuietApprovalModel = {
  title: string
  /** Mono text at the right of the header, e.g. "build · sandbox on". */
  meta?: string
  command?: string
  hint?: string
  primary: { label: string; onSelect?: () => void }
  secondary?: { label: string; onSelect?: () => void }
  deny?: { label: string; onSelect?: () => void }
  /** A risky action makes Deny the filled default (the unified approval card's rule). */
  risky?: boolean
  /** The icon before the title. The terminal prompt is for a command; a spend cap says so with a meter; an offer of a session of its own with a chat bubble. */
  icon?: "terminal" | "meter" | "session"
  /** Set for a plan: the card then draws the plan and its three answers, not `command`, `secondary` and `deny`. */
  plan?: QuietPlanModel
}

/**
 * A session the brain suggested on its own, as a card under the last message: nothing has started. "Start it" begins the
 * session, "Not now" drops the card. `brief` is the first line of the brief, the whole of it is `briefFull` (the tooltip).
 */
export type QuietProposalModel = {
  id: string
  title: string
  name: string
  brief: string
  briefFull: string
  /** Mono text at the right of the header: the model the session would use, when the brain named one. */
  meta?: string
  /** "Own worktree and branch · Copy of this conversation". */
  params: string
  state: "idle" | "starting" | "failed"
  /** Set in the `failed` state: what went wrong, in a sentence. */
  error?: string
  start: { label: string; onSelect?: () => void }
  dismiss: { label: string; onSelect?: () => void }
}

export type QuietBlock =
  /** A paragraph; `{ code }` segments are inline code. Fixtures only: a real reply is a `markdown` block. */
  | { type: "text"; segments: readonly (string | { code: string })[] }
  /**
   * A text part of a reply, as the model wrote it: markdown. `id` is stable across the stream (the message and the part's
   * place in it), so the view keeps its renderer while the text grows; `streaming` is true while that text still grows.
   */
  | { type: "markdown"; id: string; text: string; streaming: boolean }
  | {
      type: "actions"
      /** "4 actions · 9 s", or "<summary> · 4 actions" when collapsed. */
      label: string
      open: boolean
      rows: readonly QuietActionRow[]
      onToggle?: () => void
    }
  /** A result line outside a group, e.g. `test  flutter test test/vpn/ · 46 passed`. */
  | { type: "row"; label: string; detail: readonly Segment[] }
  | { type: "diff"; file: string; lines: readonly QuietDiffLine[] }
  | { type: "shell"; command: string; status?: string; output?: string }
  | { type: "approval"; model: QuietApprovalModel }
  | { type: "proposal"; model: QuietProposalModel }
  /** A note another session left in this one, e.g. "worker: finished a turn", with a way to open that session. */
  | { type: "note"; id: string; label: string; text: string; open?: { label: string; onSelect?: () => void } }
  /** The quiet line of a permission question a model answered in Auto mode; `deny` is the one to notice. */
  | { type: "decision"; id: string; text: string; tone: "allow" | "deny" }
  | { type: "waiting"; label: string }

export type QuietTurn =
  | { type: "user"; id: string; text: string }
  | { type: "assistant"; id: string; blocks: readonly QuietBlock[] }

export type QuietComposerFooter = {
  /** "build ▾" and "opus 5.5 ▾". */
  chips: readonly string[]
  /** "64k of 200k · $0.41". */
  counter?: string
}
