import { Show, createSignal, onCleanup, onMount, type JSX } from "solid-js"
import { ComposerFrame, ProgressHairline, TurnStatus, thousands, watchIconSwap } from "@molly/quiet-kit"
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
  let card!: HTMLDivElement
  const [escStops, setEscStops] = createSignal(false)

  onMount(() => {
    // Send turns into Stop when a turn starts, and back when it ends; the kit plays the swap of its icon.
    onCleanup(watchIconSwap(card, '[data-action="composer-submit"]', "send"))

    // Escape stops the turn only from the composer's field with no list of suggestions open (the `prompt.stop` command of the
    // composer): the line over it names the key only then.
    const sync = () => {
      const editor = card.querySelector('[data-component="composer-editor"]')
      setEscStops(!!editor?.contains(document.activeElement) && !card.querySelector('[data-component="composer-suggestions"]'))
    }

    const observer = new MutationObserver(sync)
    observer.observe(card, { subtree: true, childList: true })
    // Focus leaves before the next element takes it: read where it went once it has.
    const later = () => queueMicrotask(sync)
    document.addEventListener("focusin", sync)
    document.addEventListener("focusout", later)
    sync()
    onCleanup(() => {
      observer.disconnect()
      document.removeEventListener("focusin", sync)
      document.removeEventListener("focusout", later)
    })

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
              announce={status().phase}
              meta={[
                ...(status().progress ? [<span>{status().progress}</span>] : []),
                <Seconds from={status().startedAt} to={status().endedAt} />,
                <span title={language.t("quiet.status.tokens")}>
                  {language.t("quiet.status.written", { count: thousands(status().tokens, language.intl()) })}
                </span>,
              ]}
              stop={escStops() ? { key: "Esc", label: language.t("quiet.status.stop") } : undefined}
            />
          )}
        </Show>
        <ComposerFrame quiet="composerFrame" live={props.working ?? false}>
          <div class="q-session-composer" data-quiet="composer" ref={card}>
            <ProgressHairline quiet="composerEdge" inset="card" active={props.working ?? false} />
            {props.composer}
            <Show when={props.counter}>
              <span class="q-counter" data-quiet="counter">
                {props.counter}
              </span>
            </Show>
          </div>
        </ComposerFrame>
      </div>
    </div>
  )
}
