import { For, Show, type JSX } from "solid-js"
import { TextField } from "./controls"
import { Text } from "./layout"
import { moveIndex } from "./overlay-logic"
import "./optionlist.css"

export type OptionItem = {
  label: string
  selected: boolean
  /** The label is a branch, a path, an id: the mono face. */
  mono?: boolean
  /** A short muted line at the right edge of the row (where a folder is, which repository a worktree belongs to). */
  hint?: string
  /** Where a long hint is cut: at the end (default), or at the start, so a path keeps the folders that tell rows apart. */
  hintClip?: "end" | "start"
  /** Hooks for scripts and tests: `data-quiet` on the row. */
  quiet?: string
  onSelect: () => void
}

/**
 * A list of options that sits in the page (inside a panel), not under a button: an optional search field, a scrolling
 * `listbox` of options, one line of text when there is nothing to show. The search text belongs to the caller, so the options
 * can come from a server (the branches of a repository). Arrows, Home and End move the focus through the options; the search
 * field takes the focus when it appears. For a short fixed list under a button use `Select`.
 */
export function OptionList(props: {
  label: string
  options: readonly OptionItem[]
  search?: { label: string; value: string; onInput: (value: string) => void }
  /** What stands in for an empty list: "No branches found", "Loading branches". */
  note?: JSX.Element
  quiet?: string
}) {
  let box: HTMLDivElement | undefined

  const keys = (event: KeyboardEvent) => {
    const rows = Array.from(box?.querySelectorAll<HTMLElement>("[role='option']") ?? [])
    const next = moveIndex(event.key, rows.findIndex((row) => row === document.activeElement), rows.length)

    if (next === undefined) return

    event.preventDefault()
    rows[next]?.focus()
  }

  return (
    <div class="qk-optionlist" data-quiet={props.quiet}>
      <Show when={props.search}>
        {(search) => (
          <TextField
            label={search().label}
            placeholder={search().label}
            value={search().value}
            onInput={search().onInput}
            width="fill"
            autofocus
            // Down from the field goes to the first option.
            onKeyDown={(event) => event.key === "ArrowDown" && (event.preventDefault(), box?.querySelector<HTMLElement>("[role='option']")?.focus())}
          />
        )}
      </Show>
      <div ref={box} class="qk-optionlist-items" role="listbox" aria-label={props.label} onKeyDown={keys}>
        <For each={props.options}>
          {(option) => (
            <button
              type="button"
              role="option"
              class="qk-option"
              data-mono={option.mono ? "" : undefined}
              data-quiet={option.quiet}
              aria-selected={option.selected}
              onClick={() => option.onSelect()}
            >
              <Show when={option.hint} fallback={option.label}>
                <span class="qk-option-label">{option.label}</span>
                {/* Cut at the start: the box runs right to left, and the marks keep the path's own order inside it. */}
                <span class="qk-option-hint" data-clip={option.hintClip === "start" ? "start" : undefined} title={option.hint}>
                  {option.hintClip === "start" ? `‎${option.hint}‎` : option.hint}
                </span>
              </Show>
            </button>
          )}
        </For>
        <Show when={props.note}>
          <Text as="div" size="caption" tone="muted" class="qk-optionlist-note">
            {props.note}
          </Text>
        </Show>
      </div>
    </div>
  )
}
