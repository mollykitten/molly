// View models of the Quiet session view (screens 06 and 07). The components render these; the adapter builds them from
// upstream messages, tools and requests, and the fixture from the mockups' sample content.

import type { LearnedNotice } from "../adapter/learned-map"
import type { PromptAttachment } from "@opencode/client/promise"

export type Tone = "muted" | "accent" | "del"

/** A run of text with an optional tone, e.g. `+6` in the accent color. */
export type Segment = string | { text: string; tone: Tone }

/** What kind of thing a step did: it picks the verb, and the summary counts steps by kind. */
export type QuietStepKind = "read" | "find" | "edit" | "run" | "web" | "agent" | "tool"

/** A line of a command's live tail; `mark` is a test the runner reported as passed or failed. */
export type QuietTailLine = { text: string; mark?: "pass" | "fail" }

/**
 * The live tail of a long command: its last lines, and either a test run's progress (`meter`: the fraction done, unknown
 * while the runner has not said its total, and "12/214") or, for any other command, how long it has run (`time`).
 */
export type QuietTail = {
  lines: readonly QuietTailLine[]
  meter?: { fraction?: number; label: string }
  /** When the command started: the view counts its seconds while there is no meter. */
  startedAt: number
}

/**
 * One tool call of a turn as a step: the verb of its kind ("Reading"), what it acts on in mono, its state, and a note at the end
 * of its row (`+4 −2`, `214/214 ✓`, the seconds a command has run). `tail` is set while a long command runs; `result` is what a
 * finished step left to look at (the diff of an edit, the output of a command), which its row opens.
 */
export type QuietStep = {
  id: string
  kind: QuietStepKind
  verb: string
  target: string
  status: "running" | "done" | "failed"
  note?: { text: string; tone?: "ok" | "del" }
  /** Set while a command without a meter runs: the view shows its seconds as the note. */
  startedAt?: number
  tail?: QuietTail
  result?: readonly QuietBlock[]
  open?: boolean
  onToggle?: () => void
}

/** The model thinking between steps: "Thinking", shimmering, with the reasoning it streams, which opens under it. */
export type QuietThinking = { label: string; reasoning?: string; open: boolean; onToggle: () => void }

/** What a turn does right now: a step in progress, or thinking. */
export type QuietLive = { type: "step"; step: QuietStep } | { type: "thinking"; thinking: QuietThinking }

export type QuietDiffLine = { kind: "ctx" | "add" | "del"; text: string }

/** What an answer to the plan card came to: the request was answered, or the reason it was not (shown on the card). */
export type QuietPlanApprovalOutcome = { ok: true } | { ok: false; error: string }

/**
 * The agent's plan, waiting for approval: the markdown to read and three answers. Approving first puts the session in the
 * mode of the button, and only then answers the request; "Keep planning" answers with the user's edits, if any.
 */
export type QuietPlanApproval = {
  /** The request's id: a new request is a new card, with the edits field closed and empty. */
  id: string
  text: string
  /** True while an answer to this request is in flight: every answer waits, so a second one cannot change the mode under the first. */
  responding: boolean
  acceptEdits: { label: string; onSelect: () => Promise<QuietPlanApprovalOutcome> }
  manual: { label: string; onSelect: () => Promise<QuietPlanApprovalOutcome> }
  keep: {
    label: string
    placeholder: string
    send: string
    onSend: (feedback: string) => Promise<QuietPlanApprovalOutcome>
  }
}

/**
 * A change to Molly's own settings that the agent proposed with `molly_settings`: what it does, the exact text or server it
 * would write, the secret fields only the person fills, and two answers. Apply writes the change first and answers the
 * request only once it is written; Reject answers it and writes nothing.
 */
export type QuietSettingsApproval = {
  /** The request's id: a new request is a new card, with its fields empty. */
  id: string
  /** "Add the MCP server docs". */
  summary: string
  /** A text change: the file and its lines (all added for a new file). */
  diff?: { file: string; lines: readonly QuietDiffLine[] }
  server?: {
    /** "Command" or "Address". */
    targetLabel: string
    /**
     * The command line or the address, then `NAME=value` for each value that is not a secret, one per line. A change shows
     * the old command removed and the new one added; a removal shows it removed.
     */
    lines: readonly QuietDiffLine[]
    /** What the fields are for, above them. */
    fieldsHint: string
    fields: readonly { name: string; placeholder: string }[]
  }
  showLabel: string
  hideLabel: string
  /** True while an answer to this request is in flight. */
  responding: boolean
  apply: { label: string; onApply?: (values: Record<string, string>) => Promise<QuietPlanApprovalOutcome> }
  reject: { label: string; onSelect: () => void }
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
  plan?: QuietPlanApproval
  /** Set for a proposed change to Molly's settings: the card then draws the change and Apply / Reject. */
  settings?: QuietSettingsApproval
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

/**
 * The next-step box the agent fills with `wrap_up`: a recap, and when the decision is the person's, one question with one or
 * two buttons. An action button carries `action` (Commit, Create PR, Merge...); a reply sends its label back as the person's
 * message.
 */
export type QuietWrapUpModel = {
  label: string
  recap: string
  ask?: string
  buttons: readonly { label: string; action?: string; onSelect?: () => void }[]
}

/**
 * The plan of the session, pinned under the last message. Collapsed it is one line: the step in progress and "3 of 6";
 * open it lists every step. A step that a sub-session does shows that session's state beside it.
 */
export type QuietPlanModel = {
  title: string
  /** "3 of 6". */
  count: string
  /** The step the agent is on (else the next or the last one), shown in the collapsed line. */
  current: { text: string; status: QuietPlanStatus }
  open: boolean
  steps: readonly {
    text: string
    status: QuietPlanStatus
    /** What the status icon says to a screen reader: "Done", "In progress", "To do". */
    statusLabel: string
    child?: { status: "working" | "idle" | "waiting" | "failed"; label: string }
  }[]
  onToggle?: () => void
}

export type QuietPlanStatus = "pending" | "in_progress" | "completed" | "skipped"

/**
 * What a rewind left where the rewound messages were: that it happened, what it did to the files, and the way back. It
 * stays until a new message makes the rewind final.
 */
export type QuietRewoundModel = {
  title: string
  /** One line each: the files put back, the files left as they are. */
  lines: readonly string[]
  undo: { label: string; /** A rewind, an undo or a redo is running. */ busy: boolean; onSelect?: () => void }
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
      /**
       * A run of tool calls. The steps done fold into `summary` ("Read 2 files · 1 search", "Done in 9 s · ..." once the turn is
       * over), which opens into the list of `steps`; while it is closed, `live` (the step in progress, or thinking) stands under it.
       * No summary while nothing is done yet. `id` is the first call's: it keys the open state.
       */
      type: "actions"
      id: string
      summary?: string
      open: boolean
      steps: readonly QuietStep[]
      live?: QuietLive
      onToggle?: () => void
    }
  /** Thinking at the end of a turn that has no run of tool calls to stand under. */
  | { type: "thinking"; thinking: QuietThinking }
  /** A result line outside a group, e.g. `test  flutter test test/vpn/ · 46 passed`. */
  | { type: "row"; label: string; detail: readonly Segment[] }
  | { type: "diff"; file: string; lines: readonly QuietDiffLine[] }
  | { type: "shell"; command: string; status?: string; output?: string }
  | { type: "approval"; model: QuietApprovalModel }
  | { type: "proposal"; model: QuietProposalModel }
  /** A note another session left in this one, e.g. "worker: finished a turn", with a way to open that session. */
  | { type: "note"; id: string; label: string; text: string; open?: { label: string; onSelect?: () => void } }
  | { type: "learned"; id: string; notice: LearnedNotice }
  /** The quiet line of a permission question a model answered in Auto mode; `deny` is the one to notice. */
  | { type: "decision"; id: string; text: string; tone: "allow" | "deny" }
  /**
   * A turn that ended in an error, in place of its reply: what went wrong in a few words, the text the server sent as it came,
   * and the whole answer behind it (a response body), folded until the reader opens it.
   */
  | { type: "error"; id: string; title: string; text: string; detail?: string; open: boolean; onToggle: () => void; onOpen?: (href: string) => void }
  | { type: "plan"; model: QuietPlanModel }
  | { type: "wrapup"; model: QuietWrapUpModel }
  | { type: "rewound"; model: QuietRewoundModel }
  | { type: "waiting"; label: string }

export type QuietTurn =
  /**
   * `via` says the message was a button of the next-step box, not typed: the bubble carries that mark. `images` are the
   * images the person attached, shown in the bubble over its text; a message may have images and no text.
   */
  | {
      type: "user"
      id: string
      text: string
      images?: readonly PromptAttachment[]
      via?: string
      rewind?: { label: string; onSelect: () => void }
    }
  | { type: "assistant"; id: string; blocks: readonly QuietBlock[]; stats?: QuietTurnStats }

/**
 * The numbers of a turn, under its last reply: how it ended, when it started (the person's message) and ended, and the tokens it
 * wrote. While it runs (`running`) there is no end yet: the seconds count up and the tokens grow under the reply being written.
 */
export type QuietTurnStats = {
  outcome: "running" | "done" | "stopped" | "failed"
  /** "Failed", "Stopped": said before the numbers. A turn that is done or running says nothing: the numbers are enough. */
  label?: string
  startedAt: number
  endedAt?: number
  tokens: number
}

export type QuietComposerFooter = {
  /** "build ▾" and "opus 5.5 ▾". */
  chips: readonly string[]
  /** "64k of 200k · $0.41". */
  counter?: string
}
