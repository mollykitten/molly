import { Show, onMount, type JSX } from "solid-js"
import { QuietTimeline } from "./timeline"
import type { QuietTurn } from "./model"
import "../composer.css"
import "./session.css"

/**
 * The children of the shell's `<main>` on a session: the conversation column and, pinned below it, the composer.
 * The composer comes in as an element (the real one, or a fixture's) and takes the Quiet card by CSS.
 */
export function QuietSessionBody(props: {
  turns: readonly QuietTurn[]
  composer: JSX.Element
  /** "64k of 200k · $0.41", drawn next to the send button. */
  counter?: string
  /** Receives the scrolling element, so the page can follow the conversation. */
  scrollRef?: (element: HTMLDivElement) => void
}) {
  let card!: HTMLDivElement

  onMount(() => {
    card.querySelector('[data-action="composer-submit"]')?.setAttribute("data-quiet", "send")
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
        <div class="q-session-composer" data-quiet="composer" ref={card}>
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
