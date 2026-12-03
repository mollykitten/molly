import { createEffect, createSignal, createUniqueId, For, onCleanup, Show, type JSX } from "solid-js"

// The small pieces Safety and Bench are built from, as the artboards (16, 15) draw them. Presentational.

export function Segment<T extends string>(props: {
  label: string
  items: readonly { value: T; label: string }[]
  value: T
  disabled?: boolean
  onChange: (value: T) => void
  quiet?: string
}) {
  return (
    <div role="group" aria-label={props.label} class="qs-segment" data-quiet={props.quiet}>
      <For each={props.items}>
        {(item) => (
          <button
            type="button"
            aria-pressed={props.value === item.value}
            disabled={props.disabled}
            onClick={() => props.value !== item.value && props.onChange(item.value)}
          >
            {item.label}
          </button>
        )}
      </For>
    </div>
  )
}

export function Switch(props: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
  quiet?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      class="qs-switch"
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

/** A settings row: a label and a hint on the left, the control on the right. */
export function Row(props: { title: string; hint: JSX.Element; children: JSX.Element; wide?: boolean }) {
  return (
    <div class="qs-row" data-wide={props.wide ? "" : undefined}>
      <div class="qs-row-text">
        <span class="qs-row-title">{props.title}</span>
        <span class="qs-row-hint">{props.hint}</span>
      </div>
      {props.children}
    </div>
  )
}

export function SectionHead(props: { title: string; hint: string }) {
  return (
    <div class="qs-section-head">
      <h2>{props.title}</h2>
      <div>{props.hint}</div>
    </div>
  )
}

export function Th(props: { children: JSX.Element; end?: boolean }) {
  return (
    <th scope="col" data-end={props.end ? "" : undefined}>
      {props.children}
    </th>
  )
}

export function Mono(props: { children: JSX.Element; tone?: "strong" | "soft" | "muted"; small?: boolean }) {
  return (
    <span class="qs-mono" data-tone={props.tone} data-small={props.small ? "" : undefined}>
      {props.children}
    </span>
  )
}

export function LinkButton(props: { children: JSX.Element; onClick: () => void; disabled?: boolean }) {
  return (
    <a
      href="#"
      class="qs-link"
      aria-disabled={props.disabled}
      onClick={(event) => {
        event.preventDefault()

        if (!props.disabled) props.onClick()
      }}
    >
      {props.children}
    </a>
  )
}

export function Notice(props: { icon: JSX.Element; tone?: "warn"; children: JSX.Element; quiet?: string }) {
  return (
    <div class="qs-notice" data-tone={props.tone} data-quiet={props.quiet}>
      {props.icon}
      <span>{props.children}</span>
    </div>
  )
}

export function ErrorLine(props: { message: string | undefined }) {
  return (
    <Show when={props.message}>
      {(message) => (
        <div class="qs-error" role="alert">
          {message()}
        </div>
      )}
    </Show>
  )
}

/**
 * A button that opens a list of choices, as the pickers of Safety and Models do: the chosen one is marked, the arrows
 * move through the list, Enter or Space picks, and Escape closes the list and nothing else (the settings screen leaves
 * on Escape unless something inside handled it).
 */
export function Dropdown<T extends string | number>(props: {
  label: string
  items: readonly { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  action?: string
}) {
  const id = createUniqueId()
  const [open, setOpen] = createSignal(false)
  let root: HTMLDivElement | undefined
  let trigger: HTMLButtonElement | undefined

  const current = () => props.items.find((item) => item.value === props.value)?.label ?? String(props.value)

  const entries = () => Array.from(root?.querySelectorAll<HTMLElement>("li[role='option']") ?? [])

  const move = (delta: number) => {
    const list = entries()
    const at = list.findIndex((item) => item === document.activeElement)

    list[Math.min(list.length - 1, Math.max(0, at + delta))]?.focus()
  }

  const close = () => {
    setOpen(false)
    trigger?.focus()
  }

  const pick = (value: T) => {
    close()

    if (value !== props.value) props.onChange(value)
  }

  // A click anywhere else closes the list; opening it puts the keyboard on the chosen entry.
  createEffect(() => {
    if (!open()) return

    const away = (event: PointerEvent) => event.target instanceof Node && !root?.contains(event.target) && setOpen(false)

    document.addEventListener("pointerdown", away)
    onCleanup(() => document.removeEventListener("pointerdown", away))
    queueMicrotask(() => root?.querySelector<HTMLElement>("li[aria-selected='true'], li[role='option']")?.focus())
  })

  return (
    <div
      class="qs-picker qs-dropdown"
      ref={root}
      onKeyDown={(event) => {
        if (!open()) return

        if (event.key === "Escape") {
          event.preventDefault()
          event.stopPropagation()
          close()
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault()
          move(event.key === "ArrowDown" ? 1 : -1)
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        data-action={props.action}
        aria-haspopup="listbox"
        aria-expanded={open()}
        aria-controls={id}
        aria-label={props.label}
        onClick={() => setOpen(!open())}
      >
        {current()} ▾
      </button>
      <Show when={open()}>
        <div class="qs-pop">
          <ul id={id} role="listbox" aria-label={props.label}>
            <For each={props.items}>
              {(item) => (
                <li
                  role="option"
                  tabindex="0"
                  aria-selected={item.value === props.value}
                  onClick={() => pick(item.value)}
                  onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && (event.preventDefault(), pick(item.value))}
                >
                  {item.label}
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>
    </div>
  )
}
