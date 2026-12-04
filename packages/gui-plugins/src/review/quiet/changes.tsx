import { createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import { createKeyed } from "@opencode/plugin/gui"
import type { ChangeMode } from "../model"
import type { QuietChangeFile, QuietChangeTotals, QuietScope } from "./map"
import { statusLetter } from "./map"

// The stroke icons of the Quiet set (24 grid). Local copies: this view lives in a plugin and cannot import the app's.
const Svg = (props: { size?: number; children: JSX.Element }) => (
  <svg
    aria-hidden="true"
    width={props.size ?? 16}
    height={props.size ?? 16}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    {props.children}
  </svg>
)

export const ChevronIcon = () => (
  <Svg>
    <path d="M6 9l6 6 6-6" />
  </Svg>
)

export const UnifiedIcon = () => (
  <Svg>
    <rect x="4" y="4" width="16" height="16" rx="3" />
    <path d="M4 12h16" />
  </Svg>
)

export const SplitIcon = () => (
  <Svg>
    <rect x="4" y="4" width="16" height="16" rx="3" />
    <path d="M12 4v16" />
  </Svg>
)

export const OpenIcon = () => (
  <Svg>
    <path d="M14 4h6v6" />
    <path d="M20 4l-9 9" />
    <path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />
  </Svg>
)

export const RevertIcon = () => (
  <Svg>
    <path d="M9 14L4 9l5-5" />
    <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
  </Svg>
)

export const UnchangedIcon = () => (
  <Svg>
    <path d="M4 7h16" />
    <path d="M4 17h16" />
    <path d="M8 12h8" stroke-dasharray="2 3" />
  </Svg>
)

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
    <section class="qc" aria-label={props.label} data-quiet="changes">
      <header class="qc-bar" data-quiet="changesBar">
        <h2 class="qc-title">{props.title}</h2>
        <Show when={props.state.type === "ready"}>
          <span class="qc-summary" data-quiet="changesSummary">
            {props.summary}
            <span class="qc-add">+{props.totals.additions}</span>
            <span class="qc-del">−{props.totals.deletions}</span>
          </span>
        </Show>
        <span class="qc-grow" />
        <Show when={props.scopes.length > 1}>
          <div role="group" aria-label={props.scopeLabel} class="qc-seg" data-quiet="changesScope">
            <For each={props.scopes}>
              {(scope) => (
                <button
                  type="button"
                  aria-pressed={props.scope === scope.key}
                  title={props.scopeHint(scope.key)}
                  data-scope={scope.key}
                  onClick={() => props.onScope(scope.key)}
                >
                  {scope.label}
                </button>
              )}
            </For>
          </div>
        </Show>
        <Show when={props.state.type === "ready"}>
          <div role="group" aria-label={props.layoutLabel} class="qc-seg qc-seg--icons" data-quiet="changesLayout">
            <button
              type="button"
              aria-pressed={props.layout === "unified"}
              aria-label={props.layoutNames.unified}
              title={props.layoutNames.unified}
              onClick={() => props.onLayout("unified")}
            >
              <UnifiedIcon />
            </button>
            <button
              type="button"
              aria-pressed={props.layout === "split"}
              aria-label={props.layoutNames.split}
              title={props.layoutNames.split}
              onClick={() => props.onLayout("split")}
            >
              <SplitIcon />
            </button>
          </div>
          <button
            type="button"
            class="qc-icon"
            aria-pressed={props.unchanged.on}
            aria-label={props.unchanged.label}
            title={props.unchanged.label}
            data-quiet="changesUnchanged"
            onClick={() => props.unchanged.onToggle()}
          >
            <UnchangedIcon />
          </button>
        </Show>
      </header>

      <Show
        when={props.state.type === "ready"}
        fallback={<QuietChangesNotice state={props.state} loadingLabel={props.loadingLabel} />}
      >
        <div class="qc-body">
          <nav class="qc-files" aria-label={props.filesLabel} data-quiet="changesFiles">
            <For each={props.files}>
              {(file) => (
                <button
                  type="button"
                  class="qc-file"
                  aria-current={shown() === file.path ? "true" : undefined}
                  title={file.path}
                  data-path={file.path}
                  onClick={() => choose(file.path)}
                >
                  <span class="qc-letter" data-status={file.status} aria-hidden="true">
                    {statusLetter(file.status)}
                  </span>
                  <span class="qc-file-name">
                    {file.name}
                    <Show when={file.dir}>
                      <span class="qc-file-dir">{file.dir}</span>
                    </Show>
                  </span>
                  <span class="qc-file-counts">
                    <Show when={file.additions > 0}>
                      <span class="qc-add">+{file.additions}</span>
                    </Show>
                    <Show when={file.deletions > 0}>
                      <span class="qc-del">−{file.deletions}</span>
                    </Show>
                  </span>
                </button>
              )}
            </For>
          </nav>
          <div class="qc-stack" ref={setStack} data-quiet="changesStack">
            <For each={props.files}>{(file) => props.card(file, stack)}</For>
          </div>
        </div>
      </Show>
    </section>
  )
}

function QuietChangesNotice(props: { state: QuietChangesState; loadingLabel: string }) {
  const state = () => props.state

  return (
    <div class="qc-notice" data-quiet="changesNotice">
      {(() => {
        const current = state()

        if (current.type === "loading")
          return (
            <p role="status" class="qc-muted">
              {props.loadingLabel}
            </p>
          )

        if (current.type === "empty")
          return (
            <p role="status" class="qc-muted">
              {current.message}
            </p>
          )

        if (current.type === "unavailable")
          return (
            <div role="alert" class="qc-notice-block">
              <p>{current.message}</p>
              <Show when={current.detail}>
                <p class="qc-muted">{current.detail}</p>
              </Show>
              <button type="button" class="qc-btn" onClick={() => current.retry.onSelect()}>
                {current.retry.label}
              </button>
            </div>
          )

        if (current.type === "no-git")
          return (
            <div class="qc-notice-block">
              <p>{current.title}</p>
              <p class="qc-muted">{current.message}</p>
              <button
                type="button"
                class="qc-btn"
                disabled={current.create.pending}
                onClick={() => current.create.onSelect()}
              >
                {current.create.label}
              </button>
            </div>
          )

        return null
      })()}
    </div>
  )
}
