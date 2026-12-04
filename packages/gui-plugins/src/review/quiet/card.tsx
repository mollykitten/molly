import { createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import { createKeyed } from "@opencode/plugin/gui"
import { ChevronIcon, RevertIcon } from "./changes"
import type { QuietChangeFile } from "./map"
import { statusLetter } from "./map"

/** One run of changed lines of the file, with what its revert asks. */
export type QuietChangeBlock = {
  index: number
  /** "Lines 12 to 15", "Removed at line 9". */
  label: string
  additions: number
  deletions: number
}

type Strings = {
  fold: string
  unfold: string
  /** "Large diff, 2,100 changed lines. It draws when you open it." */
  large: string
  loading: string
  revertFile: string
  revertDo: string
  revertCancel: string
  /** "3 changes". */
  blocksSummary: (count: number) => string
  blocksLabel: string
  blockRevert: string
  blockAsk: string
}

/** Starts the work and settles when it is done. A rejection leaves the question open, so the reader can try again. */
type Action = () => Promise<void>

/**
 * One file of the Changes tab: a header that sticks to the top of the stack while the file's diff scrolls under it, the
 * file's actions, and the diff, drawn only once its card nears the visible part of the stack.
 */
export function QuietChangeCard(props: {
  file: QuietChangeFile
  scroller: () => HTMLElement | undefined
  /** The diff is too large to draw before the reader asks. */
  large: boolean
  strings: Strings
  /** The editor control, drawn by the file plugin. */
  open?: JSX.Element
  /**
   * What putting the whole file back asks, or nothing when the file cannot be put back from this view. Read once the
   * card is near the visible stack: working it out means parsing the file's patch.
   */
  revert?: () => { ask: string; run: Action } | undefined
  /** The runs of changed lines, read like `revert`. */
  blocks: () => readonly QuietChangeBlock[]
  onRevertBlock: (index: number) => Promise<void>
  /** The diff viewer. Called once the card is near the viewport, and again only after the card folds and unfolds. */
  body: () => JSX.Element
}) {
  const [folded, setFolded] = createSignal(props.large)
  const [near, setNear] = createSignal(false)
  const [asking, setAsking] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [listing, setListing] = createSignal(false)
  const [blockAsking, setBlockAsking] = createSignal<number>()

  const [card, setCard] = createSignal<HTMLElement>()

  const blocks = () => (near() ? props.blocks() : [])

  const revertOffer = () => (near() ? props.revert?.() : undefined)

  // Drawing waits for the card to come within a screen of the visible stack, so a long list of changes opens at once.
  // The observer starts once both the card and the stack exist.
  createKeyed(
    () => {
      const root = props.scroller()
      const element = card()

      return near() || !root || !element ? undefined : { root, element }
    },
    ({ root, element }) => {
      if (typeof IntersectionObserver === "undefined") return setNear(true)

      const observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return
          setNear(true)
          observer.disconnect()
        },
        { root, rootMargin: "900px 0px" },
      )

      observer.observe(element)
      onCleanup(() => observer.disconnect())
    },
    { equals: (previous, next) => previous.root === next.root && previous.element === next.element },
  )

  // A new diff for the same card (the file changed again) closes any question about the old one.
  createKeyed(
    () => props.file.additions + props.file.deletions + 1,
    () => (setAsking(false), setBlockAsking(undefined)),
  )

  const run = async (action: Action, done: () => void) => {
    if (busy()) return
    setBusy(true)

    try {
      await action()
      done()
    } catch {
      // The caller already told the reader why; the question stays open for another try.
    } finally {
      setBusy(false)
    }
  }

  const keys = (event: KeyboardEvent, close: () => void) => {
    if (event.key !== "Escape") return
    event.stopPropagation()
    close()
  }

  return (
    <article
      class="qc-card"
      ref={setCard}
      data-quiet="changesCard"
      data-path={props.file.path}
      data-folded={folded() ? "" : undefined}
    >
      <header class="qc-card-head" data-quiet="changesCardHead">
        <button
          type="button"
          class="qc-fold"
          aria-expanded={!folded()}
          aria-label={folded() ? props.strings.unfold : props.strings.fold}
          title={folded() ? props.strings.unfold : props.strings.fold}
          onClick={() => setFolded(!folded())}
        >
          <ChevronIcon />
        </button>
        <span class="qc-letter" data-status={props.file.status} aria-hidden="true">
          {statusLetter(props.file.status)}
        </span>
        <span class="qc-card-path" title={props.file.path}>
          <Show when={props.file.dir}>
            <span class="qc-card-dir">{props.file.dir}/</span>
          </Show>
          <span class="qc-card-name">{props.file.name}</span>
        </span>
        <span class="qc-card-counts">
          <Show when={props.file.additions > 0}>
            <span class="qc-add">+{props.file.additions}</span>
          </Show>
          <Show when={props.file.deletions > 0}>
            <span class="qc-del">−{props.file.deletions}</span>
          </Show>
        </span>
        <span class="qc-grow" />
        <Show when={blocks().length > 0}>
          <button
            type="button"
            class="qc-link"
            aria-expanded={listing()}
            data-quiet="changesBlocks"
            onClick={() => setListing(!listing())}
          >
            {props.strings.blocksSummary(blocks().length)}
          </button>
        </Show>
        {props.open}
        <Show when={revertOffer()}>
          <button
            type="button"
            class="qc-icon"
            aria-label={props.strings.revertFile}
            title={props.strings.revertFile}
            aria-expanded={asking()}
            data-quiet="changesRevert"
            disabled={busy()}
            onClick={() => setAsking(!asking())}
          >
            <RevertIcon />
          </button>
        </Show>
      </header>

      <Show when={asking() && revertOffer()}>
        {(revert) => (
          <div
            class="qc-confirm"
            role="alertdialog"
            aria-label={revert().ask}
            data-quiet="changesConfirm"
            onKeyDown={(event) => keys(event, () => setAsking(false))}
          >
            <span>{revert().ask}</span>
            <span class="qc-grow" />
            <button type="button" class="qc-btn" disabled={busy()} onClick={() => setAsking(false)} ref={(element) => queueMicrotask(() => element.focus())}>
              {props.strings.revertCancel}
            </button>
            <button
              type="button"
              class="qc-btn qc-btn--danger"
              disabled={busy()}
              data-quiet="changesRevertConfirm"
              onClick={() => void run(revert().run, () => setAsking(false))}
            >
              {props.strings.revertDo}
            </button>
          </div>
        )}
      </Show>

      <Show when={listing() && blocks().length > 0}>
        <ul class="qc-blocks" aria-label={props.strings.blocksLabel} data-quiet="changesBlockList">
          <For each={blocks()}>
            {(block) => (
              <li class="qc-block" data-index={block.index}>
                <Show
                  when={blockAsking() === block.index}
                  fallback={
                    <>
                      <span class="qc-block-label">{block.label}</span>
                      <span class="qc-card-counts">
                        <Show when={block.additions > 0}>
                          <span class="qc-add">+{block.additions}</span>
                        </Show>
                        <Show when={block.deletions > 0}>
                          <span class="qc-del">−{block.deletions}</span>
                        </Show>
                      </span>
                      <span class="qc-grow" />
                      <button type="button" class="qc-link" disabled={busy()} onClick={() => setBlockAsking(block.index)}>
                        {props.strings.blockRevert}
                      </button>
                    </>
                  }
                >
                  <div class="qc-block-ask" onKeyDown={(event) => keys(event, () => setBlockAsking(undefined))}>
                    <span>{props.strings.blockAsk}</span>
                    <span class="qc-grow" />
                    <button
                      type="button"
                      class="qc-btn"
                      disabled={busy()}
                      onClick={() => setBlockAsking(undefined)}
                      ref={(element) => queueMicrotask(() => element.focus())}
                    >
                      {props.strings.revertCancel}
                    </button>
                    <button
                      type="button"
                      class="qc-btn qc-btn--danger"
                      disabled={busy()}
                      data-quiet="changesBlockConfirm"
                      onClick={() => void run(() => props.onRevertBlock(block.index), () => setBlockAsking(undefined))}
                    >
                      {props.strings.revertDo}
                    </button>
                  </div>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <Show when={!folded()} fallback={<Show when={props.large}><p class="qc-card-note">{props.strings.large}</p></Show>}>
        <div class="qc-card-body" data-quiet="changesDiff">
          <Show when={near()} fallback={<p class="qc-card-note qc-muted">{props.strings.loading}</p>}>
            {props.body()}
          </Show>
        </div>
      </Show>
    </article>
  )
}
