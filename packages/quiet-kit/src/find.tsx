import { createEffect, on, Show } from "solid-js"
import { TextField } from "./controls"
import { ChevronDownIcon, ChevronUpIcon, CloseIcon } from "./icons"
import { LinkButton, Text } from "./layout"
import { Spinner } from "./live"
import { IconButton } from "./shell"
import "./find.css"

// The find bar over a conversation: one field, the count, the steps between matches and the way out. Every string comes in as a
// prop: the kit has no i18n. What is found, marked and scrolled to is the caller's; the bar only asks.

type Quiet = { quiet?: string }

/**
 * The bar that finds text in the conversation. It floats at the top end of its positioned parent (the page), over the text, and
 * moves nothing. `status` is the count ("3 of 12", "No matches"): a polite live region, so a screen reader hears it change
 * as the person types or steps; `unsure` marks a count that can still grow (the history is not loaded yet).
 *
 * The field's keys: Enter steps to the next match and Shift+Enter to the one before (never while an IME composes: that Enter
 * picks a candidate). Escape closes from anywhere in the bar (the field, an arrow, the close button), and is stopped there, so
 * whatever listens above the bar (the composer's Stop, the shell's Escape) does not also take it. With no match the arrows are
 * off; a focus that was on one goes to the field, not to the page. `note` is the line under the row: the history loading, or the
 * load that failed (`onRetry` offers another go).
 */
export function FindBar(
  props: Quiet & {
    /** The name of the search region and of its field ("Find in conversation"). */
    label: string
    placeholder?: string
    value: string
    onInput: (value: string) => void
    status: string
    /** The count may still change on its own: it is drawn quieter. */
    unsure?: boolean
    previousLabel: string
    nextLabel: string
    closeLabel: string
    /** There is nothing to step to (no match): the arrows are off. */
    stepsOff?: boolean
    onPrevious: () => void
    onNext: () => void
    onClose: () => void
    note?: { kind: "loading" | "error"; text: string; retryLabel?: string; onRetry?: () => void }
    ref?: (element: HTMLInputElement) => void
  },
) {
  let root: HTMLDivElement | undefined
  let input: HTMLInputElement | undefined
  let last: EventTarget | null = null

  // An arrow that had the focus goes off, and the browser would drop the focus to the page: the field takes it.
  createEffect(
    on(
      () => props.stepsOff,
      (off) => {
        if (!off || !(last instanceof HTMLButtonElement) || !last.disabled) return

        if (document.activeElement === document.body || root?.contains(document.activeElement)) input?.focus()
      },
      { defer: true },
    ),
  )

  return (
    <div
      ref={root}
      class="qk-find"
      role="search"
      aria-label={props.label}
      data-quiet={props.quiet}
      onFocusIn={(event) => (last = event.target)}
      onKeyDown={(event) => {
        if (event.isComposing || event.keyCode === 229 || event.key !== "Escape") return

        event.preventDefault()
        event.stopPropagation()
        props.onClose()
      }}
    >
      <div class="qk-find-row">
        <TextField
          class="qk-find-input"
          label={props.label}
          placeholder={props.placeholder}
          value={props.value}
          onInput={props.onInput}
          width="fill"
          enterkeyhint="search"
          ref={(element) => {
            input = element
            props.ref?.(element)
          }}
          onKeyDown={(event) => {
            if (event.isComposing || event.keyCode === 229) return

            if (event.key === "Enter") {
              event.preventDefault()
              if (event.shiftKey) props.onPrevious()
              else props.onNext()
            }
          }}
        />
        <span class="qk-find-count" aria-live="polite" aria-atomic="true" data-unsure={props.unsure ? "" : undefined}>
          {props.status}
        </span>
        <IconButton size={28} label={props.previousLabel} title={props.previousLabel} disabled={props.stepsOff} onClick={() => props.onPrevious()}>
          <ChevronUpIcon size={14} />
        </IconButton>
        <IconButton size={28} label={props.nextLabel} title={props.nextLabel} disabled={props.stepsOff} onClick={() => props.onNext()}>
          <ChevronDownIcon size={14} />
        </IconButton>
        <IconButton size={28} label={props.closeLabel} title={props.closeLabel} onClick={() => props.onClose()}>
          <CloseIcon size={14} />
        </IconButton>
      </div>
      <Show when={props.note} keyed>
        {(note) => (
          <div class="qk-find-note" role="status" data-kind={note.kind}>
            <Show when={note.kind === "loading"}>
              <Spinner size="sm" />
            </Show>
            <Text size="caption" tone={note.kind === "error" ? "danger" : "muted"}>
              {note.text}
            </Text>
            <Show when={note.kind === "error" && note.onRetry}>
              <LinkButton inline onClick={() => note.onRetry?.()}>
                {note.retryLabel}
              </LinkButton>
            </Show>
          </div>
        )}
      </Show>
    </div>
  )
}
