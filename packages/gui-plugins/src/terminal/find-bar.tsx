import { createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { debounce } from "@solid-primitives/scheduled"
import { usePlugin } from "@opencode/plugin/gui"
import { bufferLines, findMatches, matchFrom, revealMatch, stepMatch, type FindMatch, type FindTerm } from "./find"

/**
 * The search bar of a terminal: finds text in the scrollback and the screen, selects each hit and scrolls to it. It
 * reads the terminal's text only to search it; nothing leaves the window.
 */
export function TerminalFind(props: {
  term: FindTerm
  /** Takes focus back to the terminal, where the bar was opened from. */
  onClose: () => void
}) {
  const plugin = usePlugin()
  const [query, setQuery] = createSignal("")
  const [index, setIndex] = createSignal(-1)
  // The buffer is read when the query changes or the reader steps, so a terminal that keeps printing is searched fresh.
  const [matches, setMatches] = createSignal<readonly FindMatch[]>([])
  let input!: HTMLInputElement

  // Reading ten thousand rows of scrollback on every key is slow: past a couple of thousand rows the search waits for a
  // pause in typing. A short screen answers as the reader types.
  const LARGE_BUFFER_ROWS = 2_000
  const PAUSE_MS = 150

  const search = (next: string) => {
    const found = findMatches(bufferLines(props.term), next)
    setMatches(found)
    const first = found.length === 0 ? -1 : matchFrom(found, props.term.buffer.active.length - props.term.rows)
    setIndex(first)

    if (first >= 0) revealMatch(props.term, found[first]!)
  }

  const searchLater = debounce(search, PAUSE_MS)
  onCleanup(() => searchLater.clear())

  const type = (next: string) => {
    setQuery(next)

    if (props.term.buffer.active.length > LARGE_BUFFER_ROWS) return searchLater(next)
    searchLater.clear()
    search(next)
  }

  const step = (direction: 1 | -1) => {
    // A search still waiting for a pause is settled first, so Enter steps through the hits of what is in the field.
    searchLater.clear()

    // Printing since the last search moved the hits: search again before stepping.
    const found = findMatches(bufferLines(props.term), query())
    setMatches(found)
    const next = stepMatch(Math.min(index(), found.length - 1), found.length, direction)
    setIndex(next)

    if (next >= 0) revealMatch(props.term, found[next]!)
  }

  onMount(() => input.focus())

  const status = createMemo(() => {
    if (query() === "") return ""

    if (matches().length === 0) return plugin.t("find.none")

    return plugin.t("find.count", { index: index() + 1, count: matches().length })
  })

  return (
    <div
      class="tf"
      role="search"
      aria-label={plugin.t("find.label")}
      data-component="terminal-find"
      data-prevent-autofocus
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault()
          event.stopPropagation()
          props.onClose()
        }
      }}
    >
      <input
        ref={input}
        class="tf-input"
        type="text"
        spellcheck={false}
        autocomplete="off"
        placeholder={plugin.t("find.placeholder")}
        aria-label={plugin.t("find.label")}
        value={query()}
        onInput={(event) => type(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return
          event.preventDefault()
          step(event.shiftKey ? -1 : 1)
        }}
      />
      <span class="tf-status" role="status" aria-live="polite">
        {status()}
      </span>
      <button type="button" class="tf-button" aria-label={plugin.t("find.previous")} title={plugin.t("find.previous")} disabled={matches().length === 0} onClick={() => step(-1)}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M6 15l6-6 6 6" />
        </svg>
      </button>
      <button type="button" class="tf-button" aria-label={plugin.t("find.next")} title={plugin.t("find.next")} disabled={matches().length === 0} onClick={() => step(1)}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      <button type="button" class="tf-button" aria-label={plugin.t("find.close")} title={plugin.t("find.close")} onClick={() => props.onClose()}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  )
}
