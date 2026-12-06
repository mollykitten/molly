import { createEffect, createSignal, createUniqueId, For, onCleanup, onMount, Show, type JSX } from "solid-js"
import { Button } from "./controls"

// Floating things. A popover and what is built on it (select, menu) closes on a press anywhere else and on Escape, and Escape
// closes it and nothing else (the settings screen leaves on Escape unless something inside handled it). A dialog is modal:
// the keyboard stays inside it, Escape and the scrim close it, focus goes back to what opened it.

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** A panel anchored to its trigger. The trigger is yours; the panel shows while `open`. */
export function Popover(props: {
  open: boolean
  onClose: () => void
  trigger: JSX.Element
  align?: "start" | "end"
  children: JSX.Element
  /** Which element inside takes focus when it opens. */
  focus?: string
}) {
  let root: HTMLDivElement | undefined

  createEffect(() => {
    if (!props.open) return

    const away = (event: PointerEvent) => event.target instanceof Node && !root?.contains(event.target) && props.onClose()

    document.addEventListener("pointerdown", away)
    onCleanup(() => document.removeEventListener("pointerdown", away))
    queueMicrotask(() => root?.querySelector<HTMLElement>(props.focus ?? "[aria-selected='true'], [role='option'], [role='menuitem']")?.focus())
  })

  return (
    <div
      class="qk-pop-root"
      ref={root}
      onKeyDown={(event) => {
        if (!props.open || event.key !== "Escape") return

        event.preventDefault()
        event.stopPropagation()
        props.onClose()
        root?.querySelector<HTMLElement>("button")?.focus()
      }}
    >
      {props.trigger}
      <Show when={props.open}>
        <div class="qk-pop" data-align={props.align ?? "end"}>
          {props.children}
        </div>
      </Show>
    </div>
  )
}

function arrows(root: () => HTMLElement | undefined, selector: string) {
  return (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return

    event.preventDefault()
    const list = Array.from(root()?.querySelectorAll<HTMLElement>(selector) ?? [])
    const at = list.findIndex((item) => item === document.activeElement)

    list[Math.min(list.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)))]?.focus()
  }
}

/** A button that opens a list of choices: the chosen one is marked, arrows move, Enter or Space picks, Escape closes. */
export function Select<T extends string | number>(props: {
  label: string
  items: readonly { value: T; label: string; note?: string }[]
  value: T
  onChange: (value: T) => void
  disabled?: boolean
  mono?: boolean
  align?: "start" | "end"
  /** The `data-action` the settings search jumps to. */
  action?: string
  quiet?: string
}) {
  const id = createUniqueId()
  const [open, setOpen] = createSignal(false)
  let box: HTMLDivElement | undefined

  const current = () => props.items.find((item) => item.value === props.value)?.label ?? String(props.value)

  const pick = (value: T) => {
    setOpen(false)
    box?.querySelector<HTMLElement>("button")?.focus()

    if (value !== props.value) props.onChange(value)
  }

  return (
    <div ref={box} onKeyDown={arrows(() => box, "[role='option']")}>
      <Popover
        open={open()}
        onClose={() => setOpen(false)}
        align={props.align}
        trigger={
          <button
            type="button"
            class="qk-select-trigger"
            data-action={props.action}
            data-quiet={props.quiet}
            data-mono={props.mono ? "" : undefined}
            disabled={props.disabled}
            aria-haspopup="listbox"
            aria-expanded={open()}
            aria-controls={id}
            aria-label={props.label}
            onClick={() => setOpen(!open())}
          >
            {current()}
            <span class="qk-select-caret" aria-hidden="true">
              ▾
            </span>
          </button>
        }
      >
        <div class="qk-pop-list" id={id} role="listbox" aria-label={props.label}>
          <For each={props.items}>
            {(item) => (
              <button type="button" role="option" class="qk-option" aria-selected={item.value === props.value} onClick={() => pick(item.value)}>
                {item.label}
                <Show when={item.note}>
                  <span class="qk-option-note">{item.note}</span>
                </Show>
              </button>
            )}
          </For>
        </div>
      </Popover>
    </div>
  )
}

/** A list of actions under a button. */
export function Menu(props: {
  label: string
  trigger: (state: { open: boolean; toggle: () => void }) => JSX.Element
  items: readonly ({ label: string; onSelect: () => void; tone?: "danger"; disabled?: boolean } | "divider")[]
  align?: "start" | "end"
}) {
  const [open, setOpen] = createSignal(false)
  let box: HTMLDivElement | undefined

  return (
    <div ref={box} onKeyDown={arrows(() => box, "[role='menuitem']")}>
      <Popover open={open()} onClose={() => setOpen(false)} align={props.align} trigger={props.trigger({ open: open(), toggle: () => setOpen(!open()) })}>
        <div class="qk-pop-list" role="menu" aria-label={props.label}>
          <For each={props.items}>
            {(item) =>
              item === "divider" ? (
                <div class="qk-menu-divider" role="separator" />
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  class="qk-menu-item"
                  data-tone={item.tone}
                  disabled={item.disabled}
                  onClick={() => {
                    setOpen(false)
                    item.onSelect()
                  }}
                >
                  {item.label}
                </button>
              )
            }
          </For>
        </div>
      </Popover>
    </div>
  )
}

export function Dialog(props: {
  open: boolean
  title: string
  onClose: () => void
  width?: "wide"
  children?: JSX.Element
  actions?: JSX.Element
  quiet?: string
}) {
  return (
    <Show when={props.open}>
      <DialogBody title={props.title} onClose={props.onClose} width={props.width} actions={props.actions} quiet={props.quiet}>
        {props.children}
      </DialogBody>
    </Show>
  )
}

function DialogBody(props: { title: string; onClose: () => void; width?: "wide"; children?: JSX.Element; actions?: JSX.Element; quiet?: string }) {
  const id = createUniqueId()
  let panel!: HTMLDivElement
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined

  onMount(() => {
    const first = panel.querySelector<HTMLElement>("[data-autofocus]") ?? panel.querySelector<HTMLElement>(FOCUSABLE)

    ;(first ?? panel).focus()
  })
  onCleanup(() => opener?.isConnected && opener.focus())

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      props.onClose()
    }

    if (event.key !== "Tab") return

    const list = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE))
    const last = list.length - 1

    if (last < 0) return event.preventDefault()

    const active = list.indexOf(document.activeElement as HTMLElement)

    if (event.shiftKey && active <= 0) {
      event.preventDefault()
      list[last]?.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      list[0]?.focus()
    }
  }

  return (
    <div class="qk-scrim" onPointerDown={(event) => event.target === event.currentTarget && props.onClose()} onKeyDown={onKeyDown}>
      <div ref={panel} class="qk-dialog" role="dialog" aria-modal="true" aria-labelledby={id} tabindex="-1" data-width={props.width} data-quiet={props.quiet}>
        <h2 class="qk-dialog-title" id={id}>
          {props.title}
        </h2>
        <div class="qk-dialog-body">{props.children}</div>
        <Show when={props.actions}>
          <div class="qk-dialog-actions">{props.actions}</div>
        </Show>
      </div>
    </div>
  )
}

/** The question before something that cannot be taken back. Cancel has focus, not the dangerous answer. */
export function Confirm(props: {
  open: boolean
  title: string
  confirmLabel: string
  cancelLabel: string
  danger?: boolean
  loading?: boolean
  onConfirm: () => void
  onCancel: () => void
  children?: JSX.Element
  quiet?: string
}) {
  return (
    <Dialog
      open={props.open}
      title={props.title}
      onClose={props.onCancel}
      quiet={props.quiet}
      actions={
        <>
          <Button data-autofocus onClick={props.onCancel}>
            {props.cancelLabel}
          </Button>
          <Button variant={props.danger ? "danger" : "primary"} loading={props.loading} onClick={props.onConfirm}>
            {props.confirmLabel}
          </Button>
        </>
      }
    >
      {props.children}
    </Dialog>
  )
}
