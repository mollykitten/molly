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

export type SelectItem<T> = { value: T; label: string; note?: string }

/** Past this many choices a `filter` shows, so a long catalog stays reachable by keyboard. */
const FILTER_FROM = 10

/**
 * A button that opens a list of choices: the chosen one is marked, arrows move, Enter or Space picks, Escape closes.
 *
 * A long list can carry a `filter` field. Then the keyboard stays in the field (a combobox): what is typed stays typed, the
 * arrows move a highlight that the field names with `aria-activedescendant`, Enter picks the highlighted choice. A short list
 * has no field and the options themselves take the focus. `clear` adds a first entry that removes the setting.
 */
export function Select<T extends string | number>(props: {
  label: string
  items: readonly SelectItem<T>[]
  value: T
  onChange: (value: T) => void
  disabled?: boolean
  mono?: boolean
  align?: "start" | "end"
  /** What the button says; by default the label of the chosen item. */
  button?: string
  filter?: { label: string; empty: string; from?: number }
  clear?: { label: string; onClear: () => void }
  /** The `data-action` the settings search jumps to. */
  action?: string
  quiet?: string
}) {
  const id = createUniqueId()
  const [open, setOpen] = createSignal(false)
  const [text, setText] = createSignal("")
  const [active, setActive] = createSignal(0)
  let box: HTMLDivElement | undefined

  const current = () => props.button ?? props.items.find((item) => item.value === props.value)?.label ?? String(props.value)
  const filtered = () => props.filter !== undefined && props.items.length > (props.filter.from ?? FILTER_FROM)

  const shown = () => {
    const needle = text().trim().toLowerCase()

    return needle && filtered() ? props.items.filter((item) => item.label.toLowerCase().includes(needle)) : props.items
  }

  // The rows of the list in order: the clear entry (no value) first, then the choices.
  const rows = () => [...(props.clear ? [{ clear: true as const, label: props.clear.label, note: undefined as string | undefined }] : []), ...shown().map((item) => ({ clear: false as const, ...item }))]
  const rowID = (index: number) => `${id}-${index}`

  const close = () => {
    setOpen(false)
    setText("")
  }

  const pick = (row: ReturnType<typeof rows>[number]) => {
    close()
    box?.querySelector<HTMLElement>("button")?.focus()

    if (row.clear) props.clear?.onClear()
    else if (row.value !== props.value) props.onChange(row.value)
  }

  const start = () => {
    const at = rows().findIndex((row) => !row.clear && row.value === props.value)

    setActive(Math.max(0, at))
  }

  const onField = (event: KeyboardEvent) => {
    const last = rows().length - 1

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      setActive(Math.min(last, Math.max(0, active() + (event.key === "ArrowDown" ? 1 : -1))))
    } else if (event.key === "Enter") {
      event.preventDefault()
      const row = rows()[active()]

      if (row) pick(row)
    }
  }

  createEffect(() => {
    if (open() && filtered()) document.getElementById(rowID(active()))?.scrollIntoView?.({ block: "nearest" })
  })

  return (
    <div ref={box} data-select="" onKeyDown={filtered() ? undefined : arrows(() => box, "[role='option']")}>
      <Popover
        open={open()}
        onClose={close}
        align={props.align}
        focus={filtered() ? "input" : undefined}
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
            onClick={() => (open() ? close() : (start(), setOpen(true)))}
          >
            {current()}
            <span class="qk-select-caret" aria-hidden="true">
              ▾
            </span>
          </button>
        }
      >
        <div class="qk-pop-stack">
          <Show when={filtered()}>
            <input
              class="qk-field-input"
              role="combobox"
              aria-label={props.filter?.label}
              placeholder={props.filter?.label}
              aria-expanded="true"
              aria-controls={id}
              aria-autocomplete="list"
              aria-activedescendant={rows().length > 0 ? rowID(active()) : undefined}
              data-width="fill"
              autocomplete="off"
              spellcheck={false}
              value={text()}
              onInput={(event) => {
                setText(event.currentTarget.value)
                setActive(0)
              }}
              onKeyDown={onField}
            />
          </Show>
          <div class="qk-pop-list" id={id} role="listbox" aria-label={props.label}>
            <For each={rows()}>
              {(row, index) => (
                <button
                  type="button"
                  role="option"
                  id={rowID(index())}
                  class="qk-option"
                  tabindex={filtered() ? -1 : undefined}
                  data-clear={row.clear ? "" : undefined}
                  data-mono={props.mono ? "" : undefined}
                  data-active={filtered() && active() === index() ? "" : undefined}
                  aria-selected={!row.clear && row.value === props.value}
                  onClick={() => pick(row)}
                >
                  {row.label}
                  <Show when={row.note}>
                    <span class="qk-option-note">{row.note}</span>
                  </Show>
                </button>
              )}
            </For>
            <Show when={filtered() && shown().length === 0}>
              <div role="presentation" class="qk-option" data-empty="">
                {props.filter?.empty}
              </div>
            </Show>
          </div>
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
