import {
  Button,
  ChangesBar,
  ChangesBody,
  ChangesPane,
  ChangesState,
  DiffCounts,
  EmptyState,
  FileRow,
  IconButton,
  Segmented,
  SplitIcon,
  UnchangedIcon,
  UnifiedIcon,
} from "@opencode/quiet-kit"
import { createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import { createKeyed } from "@opencode/plugin/gui"
import type { ChangeMode } from "../model"
import type { QuietChangeFile, QuietChangeTotals, QuietScope } from "./map"
import { statusLetter } from "./map"

/** What the tab shows in place of the diffs. */
export type QuietChangesState =
  | { type: "ready" }
  | { type: "loading" }
  | { type: "empty"; message: string }
  | { type: "unavailable"; message: string; detail?: string; retry: { label: string; onSelect: () => void } }
  | {
      type: "no-git"
      title: string
      message: string
      create: { label: string; pending: boolean; onSelect: () => void }
    }

export type QuietChangesProps = {
  label: string
  title: string
  state: QuietChangesState
  files: readonly QuietChangeFile[]
  /** The file the reader asked for, from the list, a comment link or the stored selection. */
  active?: string
  onSelect: (path: string) => void
  totals: QuietChangeTotals
  /** "6 files". */
  summary: string
  scopes: readonly QuietScope[]
  scope: ChangeMode
  onScope: (scope: ChangeMode) => void
  scopeLabel: string
  scopeHint: (scope: ChangeMode) => string
  layout: "unified" | "split"
  onLayout: (layout: "unified" | "split") => void
  layoutLabel: string
  layoutNames: { unified: string; split: string }
  unchanged: { on: boolean; label: string; onToggle: () => void }
  filesLabel: string
  loadingLabel: string
  /** Draws one file's card. The view gives it the scroller the cards' lazy drawing watches. */
  card: (file: QuietChangeFile, scroller: () => HTMLElement | undefined) => JSX.Element
}

/**
 * The Changes tab of the side panel: what the agent changed, file by file, in the Quiet look. Presentational: it takes
 * view models and slots, so the same view runs on the real review and on fixtures.
 */
export function QuietChanges(props: QuietChangesProps) {
  const [stack, setStack] = createSignal<HTMLElement>()
  // The file nearest the top of the stack while it scrolls: the list marks it, and nothing scrolls because of it.
  const [reading, setReading] = createSignal<string>()

  const shown = () => reading() ?? props.active ?? props.files[0]?.path

  const cards = () => Array.from(stack()?.querySelectorAll<HTMLElement>("[data-quiet='changesCard']") ?? [])

  const cardOf = (path: string) => cards().find((card) => card.dataset.path === path)

  const scrollTo = (path: string) => {
    const element = stack()
    const card = cardOf(path)

    if (!element || !card) return
    // Instant: a jump to a file is a command, not a scene. Its header lands at the stack's top edge.
    element.scrollTo({ top: card.offsetTop - element.offsetTop, behavior: "instant" })
  }

  // A file asked for from outside (a comment's link, the stored selection) scrolls into view; one the reader scrolled
  // to does not scroll again.
  createKeyed(
    () => props.active,
    (active) => {
      if (active === reading()) return
      setReading(active)
      queueMicrotask(() => scrollTo(active))
    },
  )

  // The list follows the scroll: the card whose header was last at or above the stack's top.
  createKeyed(stack, (element) => {
    if (typeof IntersectionObserver === "undefined") return

    const seen = new Map<Element, number>()

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) seen.set(entry.target, entry.isIntersecting ? entry.boundingClientRect.top : Infinity)

        const top = Array.from(seen)
          .filter(([, offset]) => Number.isFinite(offset))
          .toSorted((a, b) => Math.abs(a[1]) - Math.abs(b[1]))[0]

        // SAFETY: only the stack's cards are observed, and every card is an element with its path in `data-path`.
        const path = top && (top[0] as HTMLElement).dataset.path

        if (path) setReading(path)
      },
      { root: element, rootMargin: "0px 0px -70% 0px", threshold: [0, 1] },
    )

    queueMicrotask(() => cards().forEach((card) => observer.observe(card)))
    onCleanup(() => observer.disconnect())
  })

  const choose = (path: string) => {
    props.onSelect(path)
    setReading(path)
    scrollTo(path)
  }

  return (
    <ChangesPane label={props.label} quiet="changes">
      <ChangesBar
        quiet="changesBar"
        title={props.title}
        summary={
          props.state.type === "ready" ? (
            <>
              {props.summary}
              <DiffCounts additions={props.totals.additions} deletions={props.totals.deletions} />
            </>
          ) : undefined
        }
        summaryQuiet="changesSummary"
      >
        <Show when={props.scopes.length > 1}>
          <Segmented
            size="sm"
            label={props.scopeLabel}
            quiet="changesScope"
            value={props.scope}
            items={props.scopes.map((scope) => ({ value: scope.key, label: scope.label, title: props.scopeHint(scope.key) }))}
            onChange={props.onScope}
          />
        </Show>
        <Show when={props.state.type === "ready"}>
          <Segmented
            size="sm"
            label={props.layoutLabel}
            quiet="changesLayout"
            value={props.layout}
            items={[
              { value: "unified", label: props.layoutNames.unified, title: props.layoutNames.unified, icon: <UnifiedIcon /> },
              { value: "split", label: props.layoutNames.split, title: props.layoutNames.split, icon: <SplitIcon /> },
            ]}
            onChange={props.onLayout}
          />
          <IconButton
            size={28}
            label={props.unchanged.label}
            title={props.unchanged.label}
            pressed={props.unchanged.on}
            quiet="changesUnchanged"
            onClick={() => props.unchanged.onToggle()}
          >
            <UnchangedIcon />
          </IconButton>
        </Show>
      </ChangesBar>

      <Show
        when={props.state.type === "ready"}
        fallback={<QuietChangesNotice state={props.state} loadingLabel={props.loadingLabel} />}
      >
        <ChangesBody
          filesLabel={props.filesLabel}
          filesQuiet="changesFiles"
          stackQuiet="changesStack"
          stackRef={setStack}
          files={
            <For each={props.files}>
              {(file) => (
                <FileRow
                  path={file.path}
                  status={file.status}
                  letter={statusLetter(file.status)}
                  name={file.name}
                  dir={file.dir}
                  additions={file.additions}
                  deletions={file.deletions}
                  current={shown() === file.path}
                  onClick={() => choose(file.path)}
                />
              )}
            </For>
          }
        >
          <For each={props.files}>{(file) => props.card(file, stack)}</For>
        </ChangesBody>
      </Show>
    </ChangesPane>
  )
}

function QuietChangesNotice(props: { state: QuietChangesState; loadingLabel: string }) {
  const state = () => props.state

  return (
    <ChangesState quiet="changesNotice">
      {(() => {
        const current = state()

        if (current.type === "loading") return <EmptyState tone="loading">{props.loadingLabel}</EmptyState>

        if (current.type === "empty") return <EmptyState>{current.message}</EmptyState>

        if (current.type === "unavailable")
          return (
            <EmptyState
              tone="error"
              title={current.message}
              action={<Button onClick={() => current.retry.onSelect()}>{current.retry.label}</Button>}
            >
              {current.detail}
            </EmptyState>
          )

        if (current.type === "no-git")
          return (
            <EmptyState
              title={current.title}
              action={
                <Button disabled={current.create.pending} onClick={() => current.create.onSelect()}>
                  {current.create.label}
                </Button>
              }
            >
              {current.message}
            </EmptyState>
          )

        return null
      })()}
    </ChangesState>
  )
}
