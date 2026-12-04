import type { Subsessions } from "@opencode/plugin-team/sessions/rpc"
import type { QuietProposalModel } from "../session/model"

// The sessions the brain suggested on its own: the plugin keeps them until the user answers or they expire, and the
// conversation of the parent shows each as a card. Everything that decides what a card says is a pure function here;
// the hook below only reads the plugin, listens for its changes and answers.

type Translate = (key: string, params?: Record<string, string | number>) => string

/** What the window knows about a card's answer while the plugin works on it. A card with no phase is idle. */
export type Phase = { state: "starting" } | { state: "failed"; message: string } | { state: "gone" }

export type ProposalCard = {
  proposal: Subsessions.Proposal
  state: "idle" | "starting" | "failed"
  error?: string
}

const MAX_BRIEF = 240

/** The first line of a brief that says something, without a heading mark, cut at 240 characters. */
export function briefLine(prompt: string) {
  const line =
    prompt
      .split("\n")
      .map((item) => item.replace(/^\s*#{1,6}\s+/, "").trim())
      .find(Boolean) ?? ""

  return line.length > MAX_BRIEF ? `${line.slice(0, MAX_BRIEF - 1).trimEnd()}…` : line
}

/**
 * What a read of the plugin leaves in the window: the read itself, plus the cards still on screen because of an answer in
 * flight. A start that failed has already taken its proposal from the plugin, so the list no longer has it, and the card
 * with its error must stay until the user dismisses it.
 */
export function reconcile(
  previous: readonly Subsessions.Proposal[],
  next: readonly Subsessions.Proposal[],
  phases: Readonly<Record<string, Phase | undefined>>,
): Subsessions.Proposal[] {
  const ids = new Set(next.map((proposal) => proposal.id))

  const kept = previous.filter((proposal) => {
    const state = phases[proposal.id]?.state

    return !ids.has(proposal.id) && (state === "starting" || state === "failed")
  })

  return [...next, ...kept]
}

/** The cards to draw: oldest first, a card the user answered left out, a card being answered or failed marked as such. */
export function proposalCards(
  proposals: readonly Subsessions.Proposal[],
  phases: Readonly<Record<string, Phase | undefined>>,
  fallbackError = "",
): ProposalCard[] {
  return proposals
    .toSorted((a, b) => a.created - b.created || a.id.localeCompare(b.id))
    .flatMap((proposal): ProposalCard[] => {
      const phase = phases[proposal.id]

      if (phase?.state === "gone") return []

      if (phase?.state === "failed") {
        return [{ proposal, state: "failed", error: phase.message.trim() || fallbackError }]
      }

      return [{ proposal, state: phase?.state === "starting" ? "starting" : "idle" }]
    })
}

/** A card as the conversation draws it. `start` and `dismiss` are the user's answers; while one runs the card is "starting". */
export function quietProposal(input: {
  card: ProposalCard
  t: Translate
  start?: (id: string) => void
  dismiss?: (id: string) => void
}): QuietProposalModel {
  const { card, t } = input
  const { proposal } = card
  const id = proposal.id

  return {
    id,
    title: t("quiet.subsessions.proposal.title"),
    name: proposal.title,
    brief: briefLine(proposal.prompt),
    briefFull: proposal.prompt.trim(),
    meta: proposal.model ?? undefined,
    params: [
      t(proposal.worktree ? "quiet.subsessions.proposal.worktree" : "quiet.subsessions.proposal.shared"),
      proposal.context === "fork" ? t("quiet.subsessions.proposal.fork") : undefined,
    ]
      .filter(Boolean)
      .join(" · "),
    state: card.state,
    error: card.state === "failed" ? t("quiet.subsessions.proposal.failed", { message: card.error ?? "" }) : undefined,
    start: { label: t("quiet.subsessions.proposal.start"), onSelect: () => input.start?.(id) },
    dismiss: { label: t("quiet.subsessions.proposal.dismiss"), onSelect: () => input.dismiss?.(id) },
  }
}
