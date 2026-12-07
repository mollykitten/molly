import { Show, createSignal, onCleanup, onMount, type JSX } from "solid-js"
import {
  Button,
  ComposerFrame,
  createMessageRoving,
  ProgressHairline,
  SelectionToolbar,
  TurnStatus,
  thousands,
  watchIconSwap,
} from "@molly/quiet-kit"
import { QuoteIcon } from "@molly/quiet-kit/icons"
import { useLanguage } from "@/runtime/i18n/language"
import { QuietTimeline, Seconds } from "./timeline"
import type { QuietTurn, QuietTurnStatus } from "./model"
import "../composer.css"
import "./session.css"

/**
 * Quoting a reply's text into the composer (the composer region's quote, without a place in the timeline to highlight).
 * `shortcut` is the key that quotes the selection, as the bar's button names it.
 */
export type QuietQuote = { available: () => boolean; add: (text: string) => void; shortcut?: () => string }

/**
 * A selection quotes when it lies inside one reply, in its text: not across the person's message or two replies, and not in a
 * step's output or a card's buttons.
 */
function insideOneReply(range: Range) {
  const element = (node: Node) => (node instanceof Element ? node : node.parentElement)
  const reply = (node: Node) => element(node)?.closest('[data-quiet="assistant"]')
  const prose = (node: Node) => element(node)?.closest(".q-md, .q-p")

  const start = reply(range.startContainer)

  return !!start && start === reply(range.endContainer) && !!prose(range.startContainer) && !!prose(range.endContainer)
}

/**
 * The text the person selected in one reply, as the browser copies it, for the quote command's key. Nothing when there is no
 * such selection: the key then does what it does anywhere else.
 */
export function selectedQuote() {
  const selection = document.getSelection()

  if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !insideOneReply(selection.getRangeAt(0))) return
  const text = selection.toString()

  return text.trim() ? text : undefined
}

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
  /**
   * Quoting text selected in a reply into the composer: a bar over the selection offers it while `available` (there is no
   * composer to quote into in a sub-session, and a shell command takes no quotes).
   */
  quote?: QuietQuote
  /** The composer takes a shell command: there Escape leaves that mode and stops no turn, so the line does not offer it. */
  shell?: () => boolean
}) {
  const language = useLanguage()
  let card!: HTMLDivElement
  let scroller: HTMLDivElement | undefined
  let column: HTMLDivElement | undefined
  // The messages are one stop of Tab, and the arrows move between them.
  createMessageRoving(() => column)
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
      <div
        class="q-scroll"
        ref={(element) => {
          scroller = element
          props.scrollRef?.(element)
        }}
      >
        <div class="q-column" data-quiet="column" ref={column}>
          <QuietTimeline turns={props.turns} />
        </div>
      </div>
      <Show when={props.quote}>
        {(quote) => (
          <SelectionToolbar
            scope={() => scroller}
            accept={(range) => quote().available() && insideOneReply(range)}
            label={language.t("quiet.message.selection")}
            quiet="quoteBar"
          >
            {(text, done) => (
              <Button
                size="sm"
                variant="ghost"
                quiet="quoteButton"
                title={quote().shortcut?.() || undefined}
                icon={<QuoteIcon size={14} />}
                onClick={() => {
                  quote().add(text())
                  done()
                }}
              >
                {language.t("quiet.message.quote")}
              </Button>
            )}
          </SelectionToolbar>
        )}
      </Show>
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
              stop={escStops() && !props.shell?.() ? { key: "Esc", label: language.t("quiet.status.stop") } : undefined}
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
