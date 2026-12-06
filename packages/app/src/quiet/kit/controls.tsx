import { createSignal, createUniqueId, For, Show, splitProps, type JSX } from "solid-js"

// The controls. Each one has the same states: focus-visible ring, disabled (half opacity, no events), and where it makes
// sense loading (a spinner, `aria-busy`) and error (`aria-invalid`, the message under the field). Props that a screen
// already needs for the e2e and the fidelity scripts (`quiet` -> `data-quiet`, `action` -> `data-action`) pass through.

type Quiet = { quiet?: string }

export type ButtonProps = JSX.ButtonHTMLAttributes<HTMLButtonElement> &
  Quiet & {
    variant?: "primary" | "secondary" | "ghost" | "danger"
    size?: "sm" | "md" | "lg"
    /** Busy: a spinner before the label, the button does not press. */
    loading?: boolean
  }

export function Button(props: ButtonProps) {
  const [own, rest] = splitProps(props, ["variant", "size", "loading", "quiet", "class", "children", "type", "disabled"])

  return (
    <button
      {...rest}
      type={own.type ?? "button"}
      class={own.class ? `qk-button ${own.class}` : "qk-button"}
      data-variant={own.variant ?? "secondary"}
      data-size={own.size ?? "md"}
      data-quiet={own.quiet}
      disabled={own.disabled || own.loading}
      aria-busy={own.loading ? "true" : undefined}
    >
      <Show when={own.loading}>
        <span class="qk-spinner" aria-hidden="true" />
      </Show>
      {own.children}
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
}) {
  return (
    <button
      type="button"
      role="switch"
      id={props.id}
      class="qk-toggle"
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
  items: readonly { value: T; label: string; quiet?: string }[]
  value: T
  disabled?: boolean
  size?: "sm"
  onChange: (value: T) => void
  quiet?: string
}) {
  return (
    <div role="group" aria-label={props.label} class="qk-segmented" data-size={props.size} data-quiet={props.quiet}>
      <For each={props.items}>
        {(item) => (
          <button
            type="button"
            aria-pressed={props.value === item.value}
            disabled={props.disabled}
            data-quiet={item.quiet}
            onClick={() => props.value !== item.value && props.onChange(item.value)}
          >
            {item.label}
          </button>
        )}
      </For>
    </div>
  )
}

/** A labelled field: label above, help and error below. Wraps any control; `TextField` and `SecretField` use it. */
export function Field(props: { label: string; help?: JSX.Element; error?: string; for?: string; children: JSX.Element }) {
  return (
    <div class="qk-field">
      <label class="qk-field-label" for={props.for}>
        {props.label}
      </label>
      {props.children}
      <Show when={props.help}>
        <span class="qk-field-help">{props.help}</span>
      </Show>
      <Show when={props.error}>
        <span class="qk-field-error" role="alert">
          {props.error}
        </span>
      </Show>
    </div>
  )
}

export type TextFieldProps = Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "onInput" | "value" | "width"> &
  Quiet & {
    /** The accessible name; shown above the field when `labelled`. */
    label: string
    labelled?: boolean
    value: string
    onInput: (value: string) => void
    help?: JSX.Element
    error?: string
    width?: "sm" | "md" | "lg" | "fill"
    mono?: boolean
    /** The `data-action` the settings search jumps to. */
    action?: string
  }

export function TextField(props: TextFieldProps) {
  const id = createUniqueId()
  const [own, rest] = splitProps(props, ["label", "labelled", "value", "onInput", "help", "error", "width", "mono", "action", "quiet", "class", "id"])

  const input = () => (
    <input
      spellcheck={false}
      autocomplete="off"
      {...rest}
      id={own.id ?? id}
      class={own.class ? `qk-field-input ${own.class}` : "qk-field-input"}
      aria-label={own.labelled ? undefined : own.label}
      aria-invalid={own.error ? "true" : undefined}
      data-width={own.width}
      data-mono={own.mono ? "" : undefined}
      data-action={own.action}
      data-quiet={own.quiet}
      value={own.value}
      onInput={(event) => own.onInput(event.currentTarget.value)}
    />
  )

  return (
    <Show when={own.labelled || own.help || own.error} fallback={input()}>
      <Field label={own.label} help={own.help} error={own.error} for={own.id ?? id}>
        {input()}
      </Field>
    </Show>
  )
}

/** A key or a token: hidden as typed, shown only while the person asks (Show / Hide), never autofilled. */
export function SecretField(props: Omit<TextFieldProps, "type" | "mono"> & { showLabel: string; hideLabel: string }) {
  const id = createUniqueId()
  const [shown, setShown] = createSignal(false)
  const [own, rest] = splitProps(props, ["showLabel", "hideLabel", "width", "labelled", "help", "error", "label", "id"])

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
      <Field label={own.label} help={own.help} error={own.error} for={own.id ?? id}>
        {body()}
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

/**
 * One of several exclusive choices, each with a name and a line under it (the setup's permission modes). A radio group:
 * the chosen one is the tab stop, the arrows move the choice and the focus together.
 */
export function ChoiceList<T extends string>(props: {
  label: string
  items: readonly { value: T; title: string; description?: JSX.Element; quiet?: string }[]
  value: T
  onChange: (value: T) => void
  quiet?: string
  /** What follows the choices inside the group (a confirmation for one of them). */
  children?: JSX.Element
}) {
  let group: HTMLDivElement | undefined

  const move = (event: KeyboardEvent) => {
    const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0

    // Only a key pressed on a choice moves it: the controls of a confirmation after the list keep their own arrows.
    if (!step || !(event.target instanceof HTMLElement) || event.target.getAttribute("role") !== "radio") return

    event.preventDefault()
    const at = props.items.findIndex((item) => item.value === props.value)
    const next = props.items[(at + step + props.items.length) % props.items.length]

    if (!next) return

    props.onChange(next.value)
    queueMicrotask(() => group?.querySelector<HTMLElement>(`[role="radio"][data-mode="${next.value}"]`)?.focus())
  }

  return (
    <div ref={group} class="qk-choices" role="radiogroup" aria-label={props.label} data-quiet={props.quiet} onKeyDown={move}>
      <For each={props.items}>
        {(item) => (
          <button
            type="button"
            role="radio"
            class="qk-choice"
            aria-checked={props.value === item.value}
            tabindex={props.value === item.value ? 0 : -1}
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
          </button>
        )}
      </For>
      {props.children}
    </div>
  )
}
