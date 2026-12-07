import { Show, onCleanup, onMount, type JSX } from "solid-js"
import { ProgressHairline, TurnStatus } from "@molly/quiet-kit"
import { useLanguage } from "@/runtime/i18n/language"
import { QuietTimeline, Seconds } from "./timeline"
import type { QuietTurn, QuietTurnStatus } from "./model"
import "../composer.css"
import "./session.css"

/**
 * The children of the shell's `<main>` on a session: the conversation column and, pinned below it, the composer.
 * The composer comes in as an element (the real one, or a fixture's) and takes the Quiet card by CSS.
 */
export function QuietSessionBody(props: {
  turns: readonly QuietTurn[]
  /** The line over the composer: what the turn does now, or that it is done. None before the first turn. */
  status?: QuietTurnStatus
  /** The agent works: the composer's top edge runs. */
  working?: boolean
  composer: JSX.Element
  /** "64k of 200k · $0.41", drawn next to the send button. */
  counter?: string
  /** Receives the scrolling element, so the page can follow the conversation. */
  scrollRef?: (element: HTMLDivElement) => void
}) {
  const language = useLanguage()
  const compact = () => new Intl.NumberFormat(language.intl(), { notation: "compact", maximumFractionDigits: 1 })
  let card!: HTMLDivElement

  onMount(() => {
    card.querySelector('[data-action="composer-submit"]')?.setAttribute("data-quiet", "send")

    // Send turns into Stop when a turn starts, and back when it ends: the new icon comes in (`session.css`), the button stays.
    // The card is watched, not the button: the composer under it is rebuilt when the session changes.
    const swap = new MutationObserver((records) => {
      for (const record of records) {
        if (!(record.target instanceof HTMLElement) || !record.target.matches('[data-action="composer-submit"]')) continue

        record.target.removeAttribute("data-swap")
        // A read of the layout between the two writes plays the animation again.
        void record.target.getBoundingClientRect()
        record.target.setAttribute("data-swap", "")
      }
    })

    swap.observe(card, { subtree: true, attributes: true, attributeFilter: ["aria-label"] })
    onCleanup(() => swap.disconnect())

    // Fixtures only: the chip the fidelity suite measures (a Design comment attached to the draft).
    card.querySelector('[data-slot="composer-attachments-scroll"] > .group')?.setAttribute("data-quiet", "attachment")
  })

  return (
    <div class="q-page">
      <div class="q-scroll" ref={props.scrollRef}>
        <div class="q-column" data-quiet="column">
          <QuietTimeline turns={props.turns} />
        </div>
      </div>
      <div class="q-composer-wrap" data-quiet="composerWrap">
        <Show when={props.status}>
          {(status) => (
            <TurnStatus
              quiet="turnStatus"
              live={status().live}
              action={status().action}
              meta={[
                <Seconds from={status().startedAt} to={status().endedAt} />,
                <span title={language.t("quiet.status.tokens")}>↓ {compact().format(status().tokens)}</span>,
              ]}
              stop={{ key: "Esc", label: language.t("quiet.status.stop") }}
            />
          )}
        </Show>
        <div class="q-session-composer" data-quiet="composer" ref={card}>
          <ProgressHairline quiet="composerEdge" active={props.working ?? false} />
          {props.composer}
          <Show when={props.counter}>
            <span class="q-counter" data-quiet="counter">
              {props.counter}
            </span>
          </Show>
        </div>
      </div>
    </div>
  )
}
