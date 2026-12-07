import { Match } from "effect"
import { For, Show, type JSX } from "solid-js"

import "./shell.css"

// Navigation inside a screen: tabs, and the stepper of the setup.

/**
 * Tabs. The default is a `tablist` of buttons that switch a panel in place. `variant="links"` is a `nav` of links, the current one
 * marked `aria-current="page"` and underlined: the tabs of a page that is somewhere else for each one (the board's projects). A
 * link goes to its `href`; without one it is a `#` anchor whose click only calls `onChange`. `variant="filters"` is the same `nav`
 * set as plain words with no padding: the filters beside a section's title (Memory's skills). They narrow a list in place and never
 * change the address, so each is a toggle button marked `aria-pressed`, not a link, and the current one is told apart by its text
 * color and by an underline, never by color alone.
 */
export function Tabs<T extends string>(props: {
  label: string
  items: readonly { value: T; label: JSX.Element; count?: number | string; quiet?: string; href?: string }[]
  value: T
  onChange: (value: T) => void
  quiet?: string
  variant?: "tabs" | "links" | "filters"
}) {
  return (
    <Show when={props.variant === "links" || props.variant === "filters"} fallback={<TabList {...props} />}>
      <nav class="qk-linktabs" data-variant={props.variant} aria-label={props.label} data-quiet={props.quiet}>
        <Show when={props.variant === "filters"} fallback={<LinkItems {...props} />}>
          <For each={props.items}>
            {(item) => (
              <button
                type="button"
                aria-pressed={props.value === item.value}
                data-quiet={item.quiet}
                onClick={() => props.onChange(item.value)}
              >
                {item.label}
                <Show when={item.count !== undefined}>
                  <span class="qk-linktab-count">{item.count}</span>
                </Show>
              </button>
            )}
          </For>
        </Show>
      </nav>
    </Show>
  )
}

function LinkItems<T extends string>(props: {
  items: readonly { value: T; label: JSX.Element; count?: number | string; quiet?: string; href?: string }[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <For each={props.items}>
      {(item) => (
        <a
          href={item.href ?? "#"}
          aria-current={props.value === item.value ? "page" : undefined}
          data-quiet={item.quiet}
          onClick={(event) => {
            if (!item.href || item.href === "#") event.preventDefault()
            props.onChange(item.value)
          }}
        >
          {item.label}
          <Show when={item.count !== undefined}>
            <span class="qk-linktab-count">{item.count}</span>
          </Show>
        </a>
      )}
    </For>
  )
}

function TabList<T extends string>(props: {
  label: string
  items: readonly { value: T; label: JSX.Element; count?: number | string; quiet?: string }[]
  value: T
  onChange: (value: T) => void
  quiet?: string
}) {
  const move = (event: KeyboardEvent) => {
    const keys = ["ArrowRight", "ArrowLeft", "Home", "End"]

    if (!keys.includes(event.key)) return

    // SAFETY: this handler is bound to the tablist `div` below, so `currentTarget` is that element.
    const list = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>("[role='tab']"))
    const at = list.findIndex((tab) => tab === document.activeElement)

    const next = Match.value(event.key).pipe(
      Match.when("Home", () => 0),
      Match.when("End", () => list.length - 1),
      Match.orElse(() => (at + (event.key === "ArrowRight" ? 1 : -1) + list.length) % list.length),
    )

    event.preventDefault()
    list[next]?.focus()
    list[next]?.click()
  }

  return (
    <div class="qk-tabs" role="tablist" aria-label={props.label} data-quiet={props.quiet} onKeyDown={move}>
      <For each={props.items}>
        {(item) => (
          <button
            type="button"
            role="tab"
            aria-selected={props.value === item.value}
            tabindex={props.value === item.value ? 0 : -1}
            data-quiet={item.quiet}
            onClick={() => props.onChange(item.value)}
          >
            {item.label}
            <Show when={item.count !== undefined}>
              <span class="qk-tab-count">{item.count}</span>
            </Show>
          </button>
        )}
      </For>
    </div>
  )
}

export type StepState = "current" | "visited" | "ahead"

/** The progress of a flow: one segment per step, a visited one can be gone back to, the one ahead cannot. */
export function Stepper(props: {
  /** "Step 2 of 6". */
  text: string
  steps: readonly { key: string; label: string; state: StepState }[]
  onGo: (key: string) => void
  quiet?: string
  position?: number
  total?: number
}) {
  return (
    <div class="qk-stepper" data-quiet={props.quiet} data-position={props.position} data-total={props.total}>
      <span class="qk-stepper-text" aria-live="polite">
        {props.text}
      </span>
      <ol>
        <For each={props.steps}>
          {(step) => (
            <li>
              <button
                type="button"
                data-dot={step.key}
                data-state={step.state}
                disabled={step.state === "ahead"}
                aria-current={step.state === "current" ? "step" : undefined}
                aria-label={step.label}
                onClick={() => step.state !== "current" && props.onGo(step.key)}
              />
            </li>
          )}
        </For>
      </ol>
    </div>
  )
}
