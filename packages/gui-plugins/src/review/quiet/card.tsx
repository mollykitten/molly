import {
  Button,
  ChangeAsk,
  ChangeBlock,
  ChangeBlocks,
  ChangeBody,
  ChangeCard,
  ChangeNote,
  ChangePath,
  DiffCounts,
  IconButton,
  LinkButton,
  RevertIcon,
  StatusLetter,
} from "@opencode/quiet-kit"
import { ChevronDownIcon } from "@opencode/quiet-kit/icons"
import { createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import { createKeyed } from "@opencode/plugin/gui"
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
    <ChangeCard
      ref={setCard}
      quiet="changesCard"
      headQuiet="changesCardHead"
      path={props.file.path}
      folded={folded()}
      lead={
        <>
          <IconButton
            size={28}
            class="qk-change-fold"
            label={folded() ? props.strings.unfold : props.strings.fold}
            title={folded() ? props.strings.unfold : props.strings.fold}
            expanded={!folded()}
            onClick={() => setFolded(!folded())}
          >
            <ChevronDownIcon />
          </IconButton>
          <StatusLetter status={props.file.status} letter={statusLetter(props.file.status)} />
          <ChangePath path={props.file.path} name={props.file.name} dir={props.file.dir} />
          <DiffCounts additions={props.file.additions} deletions={props.file.deletions} hideZero />
        </>
      }
      actions={
        <>
          <Show when={blocks().length > 0}>
            <LinkButton plain aria-expanded={listing()} quiet="changesBlocks" onClick={() => setListing(!listing())}>
              {props.strings.blocksSummary(blocks().length)}
            </LinkButton>
          </Show>
          {props.open}
          <Show when={revertOffer()}>
            <IconButton
              size={28}
              label={props.strings.revertFile}
              title={props.strings.revertFile}
              expanded={asking()}
              quiet="changesRevert"
              disabled={busy()}
              onClick={() => setAsking(!asking())}
            >
              <RevertIcon />
            </IconButton>
          </Show>
        </>
      }
    >
      <Show when={asking() && revertOffer()}>
        {(revert) => (
          <ChangeAsk
            strip
            role="alertdialog"
            label={revert().ask}
            quiet="changesConfirm"
            onKeyDown={(event) => keys(event, () => setAsking(false))}
            actions={
              <>
                <Button disabled={busy()} onClick={() => setAsking(false)} ref={(element: HTMLButtonElement) => queueMicrotask(() => element.focus())}>
                  {props.strings.revertCancel}
                </Button>
                <Button variant="danger" disabled={busy()} quiet="changesRevertConfirm" onClick={() => void run(revert().run, () => setAsking(false))}>
                  {props.strings.revertDo}
                </Button>
              </>
            }
          >
            {revert().ask}
          </ChangeAsk>
        )}
      </Show>

      <Show when={listing() && blocks().length > 0}>
        <ChangeBlocks label={props.strings.blocksLabel} quiet="changesBlockList">
          <For each={blocks()}>
            {(block) => (
              <Show
                when={blockAsking() === block.index}
                fallback={
                  <ChangeBlock
                    index={block.index}
                    label={block.label}
                    counts={<DiffCounts additions={block.additions} deletions={block.deletions} hideZero />}
                    actions={
                      <LinkButton plain disabled={busy()} onClick={() => setBlockAsking(block.index)}>
                        {props.strings.blockRevert}
                      </LinkButton>
                    }
                  />
                }
              >
                <ChangeBlock index={block.index}>
                  <ChangeAsk
                    onKeyDown={(event) => keys(event, () => setBlockAsking(undefined))}
                    actions={
                      <>
                        <Button disabled={busy()} onClick={() => setBlockAsking(undefined)} ref={(element: HTMLButtonElement) => queueMicrotask(() => element.focus())}>
                          {props.strings.revertCancel}
                        </Button>
                        <Button
                          variant="danger"
                          disabled={busy()}
                          quiet="changesBlockConfirm"
                          onClick={() => void run(() => props.onRevertBlock(block.index), () => setBlockAsking(undefined))}
                        >
                          {props.strings.revertDo}
                        </Button>
                      </>
                    }
                  >
                    {props.strings.blockAsk}
                  </ChangeAsk>
                </ChangeBlock>
              </Show>
            )}
          </For>
        </ChangeBlocks>
      </Show>

      <Show when={!folded()} fallback={<Show when={props.large}><ChangeNote>{props.strings.large}</ChangeNote></Show>}>
        <ChangeBody quiet="changesDiff">
          <Show when={near()} fallback={<ChangeNote>{props.strings.loading}</ChangeNote>}>
            {props.body()}
          </Show>
        </ChangeBody>
      </Show>
    </ChangeCard>
  )
}
