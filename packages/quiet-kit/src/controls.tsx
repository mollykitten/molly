import { Match, Predicate } from "effect"
import { createSignal, createUniqueId, For, onMount, Show, splitProps, type JSX } from "solid-js"
import { commitOnce, dataAttributes, edgeEnabled, isSubmitKey, nextEnabled } from "./controls-logic"
import "./controls.css"

// The controls. Each one has the same states: focus-visible ring, disabled (half opacity, no events), and where it makes
// sense loading (a spinner, `aria-busy`) and error (`aria-invalid`, the message under the field). Props that a screen
// already needs for the e2e and the fidelity scripts (`quiet` -> `data-quiet`, `action` -> `data-action`) pass through.

type Quiet = { quiet?: string }

export type ButtonProps = JSX.ButtonHTMLAttributes<HTMLButtonElement> &
  Quiet & {
    /** `inverse` is the page's one filled action (the top bar's, a notice's primary): the inverse ink on the inverse surface. */
    variant?: "primary" | "secondary" | "ghost" | "danger" | "inverse"
    /** `xl` is the 44px height of the "new" button and of a notice's actions. */
    size?: "sm" | "md" | "lg" | "xl"
    /** `pill` is the notice's rounded button: the pill surface, fully rounded. */
    rounding?: "pill"
    /** An icon before the label (decorative: the label names the button). While `loading` the spinner takes its place. */
    icon?: JSX.Element
    /** Shrink inside a narrow parent: the label is cut with an ellipsis instead of overflowing. */
    clip?: boolean
    /** Busy: a spinner before the label, the button does not press. */
    loading?: boolean
  }

export function Button(props: ButtonProps) {
  const [own, rest] = splitProps(props, ["variant", "size", "rounding", "icon", "clip", "loading", "quiet", "class", "children", "type", "disabled"])

  return (
    <button
      {...rest}
      type={own.type ?? "button"}
      class={own.class ? `qk-button ${own.class}` : "qk-button"}
      data-variant={own.variant ?? "secondary"}
      data-size={own.size ?? "md"}
      data-rounding={own.rounding}
      data-clip={own.clip ? "" : undefined}
      data-quiet={own.quiet}
      disabled={own.disabled || own.loading}
      aria-busy={own.loading ? "true" : undefined}
    >
      <Show
        when={own.loading}
        fallback={
          <Show when={own.icon}>
            <span class="qk-button-icon" aria-hidden="true">
              {own.icon}
            </span>
          </Show>
        }
      >
        <span class="qk-spinner" aria-hidden="true" />
      </Show>
      {own.clip ? <span class="qk-button-label">{own.children}</span> : own.children}
    </button>
  )
}

export function Toggle(props: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
  quiet?: string
  id?: string
  /** `sm` is the 34 by 20 switch of a popover. */
  size?: "sm"
}) {
  return (
    <button
      type="button"
      role="switch"
      id={props.id}
      class="qk-toggle"
      data-size={props.size}
      aria-checked={props.checked}
      aria-label={props.label}
      disabled={props.disabled}
      data-quiet={props.quiet}
      onClick={() => props.onChange(!props.checked)}
    >
      <span />
    </button>
  )
}

export function Segmented<T extends string>(props: {
  label: string
  /** `unavailable` keeps a choice in view but not in reach: `aria-disabled` and its `title` say why, the look stays. */
  items: readonly { value: T; label: string; quiet?: string; title?: string; unavailable?: boolean; icon?: JSX.Element }[]
  value: T
  disabled?: boolean
  size?: "sm"
  /** Drops out of a narrow window's top bar (the parts that can wait). */
  narrowHide?: boolean
  onChange: (value: T) => void
  quiet?: string
}) {
  return (
    <div
      role="group"
      aria-label={props.label}
      class="qk-segmented"
      data-size={props.size}
      data-narrow-hide={props.narrowHide ? "" : undefined}
      data-quiet={props.quiet}
    >
      <For each={props.items}>
        {(item) => (
          <button
            type="button"
            aria-pressed={props.value === item.value}
            aria-disabled={item.unavailable ? true : undefined}
            aria-label={item.icon ? item.label : undefined}
            title={item.title}
            disabled={props.disabled}
            data-icon={item.icon ? "" : undefined}
            data-quiet={item.quiet}
            onClick={() => props.value !== item.value && props.onChange(item.value)}
          >
            {item.icon ?? item.label}
          </button>
        )}
      </For>
    </div>
  )
}

/**
 * A labelled field: label above (or, with `layout="row"`, to the left), help and error below. Wraps any control; `TextField`,
 * `SecretField` and `TextArea` use it. `invalidTone="warn"` shows the error as a warning (a rule not met, not a failure).
 */
export function Field(props: {
  label: string
  help?: JSX.Element
  error?: string
  /** The `id` of the error line, for the control's `aria-describedby`. */
  errorId?: string
  for?: string
  layout?: "row"
  invalidTone?: "warn"
  children: JSX.Element
}) {
  return (
    <div class="qk-field" data-layout={props.layout} data-invalid-tone={props.error ? props.invalidTone : undefined}>
      <label class="qk-field-label" for={props.for}>
        {props.label}
      </label>
      {props.children}
      <Show when={props.help}>
        <span class="qk-field-help">{props.help}</span>
      </Show>
      <Show when={props.error}>
        <span class="qk-field-error" id={props.errorId} role="alert">
          {props.error}
        </span>
      </Show>
    </div>
  )
}

type Targeted<E extends Element> = { currentTarget: E; target: Element }

/** Takes the focus the moment a field appears (the HTML `autofocus` attribute only counts at page load). */
function focusOnMount(element: () => HTMLInputElement | HTMLTextAreaElement | undefined, wanted: () => boolean | undefined, select?: () => boolean | undefined) {
  onMount(() => {
    if (!wanted()) return

    queueMicrotask(() => {
      element()?.focus()

      if (select?.()) element()?.select()
    })
  })
}

export type TextFieldProps = Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "onInput" | "value" | "width" | "onSubmit" | "onKeyDown" | "onBlur" | "ref"> &
  Quiet & {
    /** The accessible name; shown above the field when `labelled`. */
    label: string
    labelled?: boolean
    value: string
    onInput: (value: string) => void
    help?: JSX.Element
    error?: string
    /** The error in the warning color (a rule not met) instead of the danger color. */
    invalidTone?: "warn"
    /** `row` puts the label to the left of the field (only with `labelled`). */
    layout?: "row"
    width?: "sm" | "md" | "lg" | "fill"
    /** `xl` is the 44px field of a notice's form (the clone address): taller, rounder, a little more air. */
    size?: "xl"
    mono?: boolean
    /**
     * `box` is the filled field; `underline` a dashed line under the text (a quick add in a list); `bare` no chrome at all
     * (the text itself, edited in place: a rename). The last two draw no label; they are named by `label` only.
     */
    variant?: "box" | "underline" | "bare"
    /** The `data-action` the settings search jumps to. */
    action?: string
    /** Enter, unless it ends an IME composition. The field keeps its text and focus; clear it from here if the entry is done. */
    onSubmit?: (value: string) => void
    /** Shift+Enter submits too (default: it does not). */
    submitOnShift?: boolean
    /** The edit is over: Enter (not an IME Enter) or blur, once per edit (Enter then the blur it causes counts once). */
    onCommit?: (value: string, how: "enter" | "blur") => void
    /** Escape: the edit is dropped; no commit follows from the blur. */
    onCancel?: () => void
    onKeyDown?: (event: KeyboardEvent & Targeted<HTMLInputElement>) => void
    onBlur?: (event: FocusEvent & Targeted<HTMLInputElement>) => void
    /** Focus the field when it appears. */
    autofocus?: boolean
    /** With `autofocus`: select the text too (a rename starts with the name selected). */
    autoselect?: boolean
    ref?: (element: HTMLInputElement) => void
  }

export function TextField(props: TextFieldProps) {
  const id = createUniqueId()

  const [own, rest] = splitProps(props, [
    "label",
    "labelled",
    "value",
    "onInput",
    "help",
    "error",
    "invalidTone",
    "layout",
    "width",
    "size",
    "mono",
    "variant",
    "action",
    "onSubmit",
    "submitOnShift",
    "onCommit",
    "onCancel",
    "onKeyDown",
    "onBlur",
    "autofocus",
    "autoselect",
    "ref",
    "quiet",
    "class",
    "id",
  ])

  const gate = commitOnce()
  let element: HTMLInputElement | undefined

  focusOnMount(() => element, () => own.autofocus, () => own.autoselect)

  const keydown = (event: KeyboardEvent & Targeted<HTMLInputElement>) => {
    own.onKeyDown?.(event)

    if (event.defaultPrevented) return

    if (event.key === "Escape" && own.onCancel) {
      gate.take()
      own.onCancel()

      return
    }

    if (!isSubmitKey(event, own.submitOnShift)) return

    own.onSubmit?.(event.currentTarget.value)

    if (own.onCommit && gate.take()) own.onCommit(event.currentTarget.value, "enter")
  }

  const errorId = () => `${own.id ?? id}-error`
  // The field's own error line joins whatever the screen already describes the input with.
  const describedBy = () => [rest["aria-describedby"], own.error && errorId()].filter(Boolean).join(" ") || undefined

  const input = () => (
    <input
      spellcheck={false}
      autocomplete="off"
      {...rest}
      ref={(node: HTMLInputElement) => {
        element = node
        own.ref?.(node)
      }}
      id={own.id ?? id}
      class={own.class ? `qk-field-input ${own.class}` : "qk-field-input"}
      aria-label={own.labelled ? undefined : own.label}
      aria-invalid={own.error ? "true" : undefined}
      aria-describedby={describedBy()}
      data-width={own.width}
      data-size={own.size}
      data-variant={own.variant}
      data-invalid-tone={own.error ? own.invalidTone : undefined}
      data-mono={own.mono ? "" : undefined}
      data-action={own.action}
      data-quiet={own.quiet}
      value={own.value}
      onFocus={() => gate.reset()}
      onInput={(event) => {
        gate.reset()
        own.onInput(event.currentTarget.value)
      }}
      onKeyDown={keydown}
      onBlur={(event) => {
        own.onBlur?.(event)

        if (own.onCommit && gate.take()) own.onCommit(event.currentTarget.value, "blur")
      }}
    />
  )

  return (
    <Show when={own.labelled || own.help || own.error} fallback={input()}>
      <Field label={own.label} help={own.help} error={own.error} errorId={errorId()} for={own.id ?? id} layout={own.layout} invalidTone={own.invalidTone}>
        {input()}
      </Field>
    </Show>
  )
}

/** A key or a token: hidden as typed, shown only while the person asks (Show / Hide), never autofilled. */
export function SecretField(props: Omit<TextFieldProps, "type" | "mono"> & { showLabel: string; hideLabel: string }) {
  const id = createUniqueId()
  const [shown, setShown] = createSignal(false)
  const [own, rest] = splitProps(props, ["showLabel", "hideLabel", "width", "labelled", "help", "error", "invalidTone", "layout", "label", "id"])

  const body = () => (
    <span class="qk-secret" data-width={own.width}>
      <TextField {...rest} label={own.label} id={own.id ?? id} error={undefined} mono width="fill" type={shown() ? "text" : "password"} autocomplete="new-password" aria-invalid={own.error ? "true" : undefined} />
      <button type="button" class="qk-link" aria-pressed={shown()} onClick={() => setShown(!shown())}>
        {shown() ? own.hideLabel : own.showLabel}
      </button>
    </span>
  )

  return (
    <Show when={own.labelled || own.help || own.error} fallback={body()}>
      <Field label={own.label} help={own.help} error={own.error} for={own.id ?? id} layout={own.layout} invalidTone={own.invalidTone}>
        {body()}
      </Field>
    </Show>
  )
}

export type TextAreaProps = Omit<JSX.TextareaHTMLAttributes<HTMLTextAreaElement>, "onInput" | "value" | "onKeyDown" | "ref" | "rows"> &
  Quiet & {
    /** The accessible name; shown above the field when `labelled`. */
    label: string
    labelled?: boolean
    value: string
    onInput: (value: string) => void
    help?: JSX.Element
    error?: string
    /** Marks the text invalid with no message of its own (the message is somewhere else). */
    invalid?: boolean
    invalidTone?: "warn"
    layout?: "row"
    /** The mono face at the caption size: text that is code or markup (a skill's file). */
    mono?: boolean
    /** Visible lines; the box is never shorter than `minHeight`. */
    rows?: number
    /** The least height: `sm` 56, `md` 72 (a plan's feedback box), `lg` 120. */
    minHeight?: "sm" | "md" | "lg"
    /** Which way the person may drag the corner. Default: vertical. */
    resize?: "none" | "vertical"
    autofocus?: boolean
    autoselect?: boolean
    onKeyDown?: (event: KeyboardEvent & Targeted<HTMLTextAreaElement>) => void
    ref?: (element: HTMLTextAreaElement) => void
  }

/** Several lines of text: a note, a feedback box. The same ring, border and invalid state as `TextField`. */
export function TextArea(props: TextAreaProps) {
  const id = createUniqueId()

  const [own, rest] = splitProps(props, [
    "label",
    "labelled",
    "value",
    "onInput",
    "help",
    "error",
    "invalid",
    "invalidTone",
    "layout",
    "mono",
    "rows",
    "minHeight",
    "resize",
    "autofocus",
    "autoselect",
    "onKeyDown",
    "ref",
    "quiet",
    "class",
    "id",
  ])

  let element: HTMLTextAreaElement | undefined

  focusOnMount(() => element, () => own.autofocus, () => own.autoselect)

  const invalid = () => Boolean(own.error || own.invalid)

  const area = () => (
    <textarea
      spellcheck={false}
      {...rest}
      ref={(node: HTMLTextAreaElement) => {
        element = node
        own.ref?.(node)
      }}
      id={own.id ?? id}
      class={own.class ? `qk-textarea ${own.class}` : "qk-textarea"}
      rows={own.rows ?? 3}
      aria-label={own.labelled ? undefined : own.label}
      aria-invalid={invalid() ? "true" : undefined}
      data-min={own.minHeight ?? "md"}
      data-resize={own.resize ?? "vertical"}
      data-mono={own.mono ? "" : undefined}
      data-invalid-tone={invalid() ? own.invalidTone : undefined}
      data-quiet={own.quiet}
      value={own.value}
      onInput={(event) => own.onInput(event.currentTarget.value)}
      onKeyDown={(event) => own.onKeyDown?.(event)}
    />
  )

  return (
    <Show when={own.labelled || own.help || own.error} fallback={area()}>
      <Field label={own.label} help={own.help} error={own.error} for={own.id ?? id} layout={own.layout} invalidTone={own.invalidTone}>
        {area()}
      </Field>
    </Show>
  )
}

export function Checkbox(props: {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  label: JSX.Element
  description?: JSX.Element
  quiet?: string
}) {
  return (
    <label class="qk-check" data-quiet={props.quiet}>
      <input type="checkbox" checked={props.checked} disabled={props.disabled} onChange={(event) => props.onChange(event.currentTarget.checked)} />
      <span class="qk-row-text">
        <span class="qk-row-title">{props.label}</span>
        <Show when={props.description}>
          <span class="qk-row-description">{props.description}</span>
        </Show>
      </span>
    </label>
  )
}

export type ChoiceItem<T extends string> = {
  value: T
  title: string
  description?: JSX.Element
  /** Short text at the right edge of the row (a shortcut, a count, a status). */
  hint?: JSX.Element
  disabled?: boolean
  quiet?: string
  /** Hooks for scripts and tests: `{ action: "x" }` becomes `data-action="x"` on the row. */
  data?: Record<string, string | undefined>
  /**
   * What opens under the row while it is the chosen one (an input for "other", a list of folders). A function is called only
   * while the row is chosen, so what it builds (fields that take the focus when they appear) is not built for a closed row.
   */
  children?: JSX.Element | (() => JSX.Element)
}

/**
 * One of several exclusive choices, each with a name and a line under it (the setup's permission modes). A radio group:
 * the chosen one is the tab stop, the arrows (and Home, End) move the focus past disabled rows. By default the choice follows
 * the focus; with `activation="click"` it follows only Enter, Space or a click, for choices that cost something to switch to.
 */
export function ChoiceList<T extends string>(props: {
  label: string
  items: readonly ChoiceItem<T>[]
  /** The chosen one; "" when none is (the first enabled row then takes the tab stop). */
  value: T | ""
  onChange: (value: T) => void
  quiet?: string
  /** Tighter rows. */
  dense?: boolean
  activation?: "select" | "click"
  /** What follows the choices inside the group (a confirmation for one of them). */
  children?: JSX.Element
}) {
  let group: HTMLDivElement | undefined

  const move = (event: KeyboardEvent) => {
    const step = Match.value(event.key).pipe(
      Match.whenOr("ArrowDown", "ArrowRight", () => 1 as const),
      Match.whenOr("ArrowUp", "ArrowLeft", () => -1 as const),
      Match.orElse(() => 0 as const),
    )

    const edge = Match.value(event.key).pipe(
      Match.when("Home", () => "first" as const),
      Match.when("End", () => "last" as const),
      Match.orElse(() => undefined),
    )

    // Only a key pressed on a choice moves it: the controls of a confirmation after the list keep their own arrows, and a list
    // nested under a choice (the worktrees under "Existing worktree") has moved its own focus already.
    if (event.defaultPrevented || (!step && !edge) || !(event.target instanceof HTMLElement) || event.target.getAttribute("role") !== "radio") return

    event.preventDefault()
    const radios = Array.from(group?.children ?? []).filter((node): node is HTMLButtonElement => node.getAttribute("role") === "radio")
    const state = radios.map((node) => ({ disabled: node.disabled }))
    const from = radios.findIndex((node) => node === event.target)
    // SAFETY: the early return above leaves only keys with a `step` or an `edge`; this branch has no `edge`, so `step` is 1 or -1, never 0.
    const to = edge ? edgeEnabled(state, edge) : nextEnabled(state, from, step as 1 | -1)
    const target = radios[to]

    if (!target || to === from) return

    target.focus()

    if (props.activation === "click") return

    const next = props.items.find((item) => item.value === target.dataset.mode)

    if (next) props.onChange(next.value)
  }

  return (
    <div ref={group} class="qk-choices" role="radiogroup" aria-label={props.label} data-dense={props.dense ? "" : undefined} data-quiet={props.quiet} onKeyDown={move}>
      <For each={props.items}>
        {(item) => (
          <>
            <button
              type="button"
              role="radio"
              class="qk-choice"
              aria-checked={props.value === item.value}
              tabindex={props.value === item.value || (!props.items.some((one) => one.value === props.value) && item === props.items.find((one) => !one.disabled)) ? 0 : -1}
              disabled={item.disabled}
              {...dataAttributes(item.data)}
              data-mode={item.value}
              data-quiet={item.quiet}
              onClick={() => props.onChange(item.value)}
            >
              <span class="qk-choice-mark" aria-hidden="true" />
              <span class="qk-row-text">
                <span class="qk-row-title">{item.title}</span>
                <Show when={item.description}>
                  <span class="qk-row-description">{item.description}</span>
                </Show>
              </span>
              <Show when={item.hint}>
                <span class="qk-choice-hint">{item.hint}</span>
              </Show>
            </button>
            <Show when={props.value === item.value && item.children}>
              <div class="qk-choice-body">{Predicate.isFunction(item.children) ? item.children() : item.children}</div>
            </Show>
          </>
        )}
      </For>
      {props.children}
    </div>
  )
}
