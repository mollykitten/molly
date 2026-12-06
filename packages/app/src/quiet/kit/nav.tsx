import { For, Show, type JSX } from "solid-js"

// Navigation inside a screen: tabs, and the stepper of the setup.

export function Tabs<T extends string>(props: {
  label: string
  items: readonly { value: T; label: JSX.Element; count?: number | string; quiet?: string }[]
  value: T
  onChange: (value: T) => void
  quiet?: string
}) {
  const move = (event: KeyboardEvent) => {
    const keys = ["ArrowRight", "ArrowLeft", "Home", "End"]

    if (!keys.includes(event.key)) return

    const list = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>("[role='tab']"))
    const at = list.findIndex((tab) => tab === document.activeElement)
    const next =
      event.key === "Home" ? 0 : event.key === "End" ? list.length - 1 : (at + (event.key === "ArrowRight" ? 1 : -1) + list.length) % list.length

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
