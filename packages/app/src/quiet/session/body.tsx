import { Show, onCleanup, onMount, type JSX } from "solid-js"
import {
  Button,
  ComposerFrame,
  createMessageRoving,
  ProgressHairline,
  SelectionToolbar,
  TurnAnnounce,
  watchIconSwap,
} from "@molly/quiet-kit"
import { QuoteIcon } from "@molly/quiet-kit/icons"
import { useLanguage } from "@/runtime/i18n/language"
import { QuietTimeline } from "./timeline"
import type { QuietTurn } from "./model"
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
  /**
   * The phase of the turn a screen reader hears (working, writing the reply, how it ended); nothing of it is on screen. What the
   * turn does is in the conversation, its seconds and tokens under the reply. None before the first turn.
   */
  phase?: string
  /** The agent works: the composer's top edge runs. */
  working?: boolean
  composer: JSX.Element
  /** Above the composer: what has to be answered before the agent can work on this server. */
  notice?: JSX.Element
  /** "64k of 200k · $0.41", drawn next to the send button. */
  counter?: string
  /** Receives the scrolling element, so the page can follow the conversation. */
  scrollRef?: (element: HTMLDivElement) => void
  /**
   * Quoting text selected in a reply into the composer: a bar over the selection offers it while `available` (there is no
   * composer to quote into in a sub-session, and a shell command takes no quotes).
   */
  quote?: QuietQuote
  /** The find bar over the conversation, while it is open. */
  find?: JSX.Element
}) {
  const language = useLanguage()
  let card!: HTMLDivElement
  let scroller: HTMLDivElement | undefined
  let column: HTMLDivElement | undefined
  // The messages are one stop of Tab, and the arrows move between them.
  createMessageRoving(() => column)

  onMount(() => {
    // Send turns into Stop when a turn starts, and back when it ends; the kit plays the swap of its icon.
    onCleanup(watchIconSwap(card, '[data-action="composer-submit"]', "send"))

    // Fixtures only: the chip the fidelity suite measures (a Design comment attached to the draft).
    card.querySelector('[data-slot="composer-attachments-scroll"] > .group')?.setAttribute("data-quiet", "attachment")
  })

  return (
    // The page is the conversation's and its composer's: a find key pressed in it finds in the session, not in a file beside it.
    <div class="q-page" data-find-scope="session">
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
      {props.find}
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
        <TurnAnnounce quiet="turnPhase" phase={props.phase} />
        {props.notice}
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
