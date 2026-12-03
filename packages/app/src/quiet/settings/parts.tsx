import { For, Show, type JSX } from "solid-js"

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
