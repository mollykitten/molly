// View models of the Quiet session view (screens 06 and 07). The components render these; the adapter builds them from
// upstream messages, tools and requests, and the fixture from the mockups' sample content.

export type Tone = "muted" | "accent" | "del"

/** A run of text with an optional tone, e.g. `+6` in the accent color. */
export type Segment = string | { text: string; tone: Tone }

export type QuietActionRow = { label: string; detail: readonly Segment[] }

export type QuietDiffLine = { kind: "ctx" | "add" | "del"; text: string }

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
  /** The icon before the title. The terminal prompt is for a command; a spend cap says so with a meter. */
  icon?: "terminal" | "meter"
}

export type QuietBlock =
  /** A paragraph; `{ code }` segments are inline code. */
  | { type: "text"; segments: readonly (string | { code: string })[] }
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
