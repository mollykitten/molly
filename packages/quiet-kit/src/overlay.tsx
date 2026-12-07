import { useDialogLayer } from "@opencode/ui/context/dialog"
import { Predicate } from "effect"
import { children as resolve, createEffect, createSignal, createUniqueId, For, onCleanup, onMount, Show, splitProps, type JSX } from "solid-js"
import { Dynamic, Portal } from "solid-js/web"
import { Button } from "./controls"
import { escapeOn, insideLayerAbove, pushLayer, type Layer } from "./layers"
import { closeIfDismissable, computePosition, embeddedEscape, firstChoice, moveIndex, opensOnKey, startArm, type Placement, type Position } from "./overlay-logic"
import { selectionAnchor, tabsIntoBar, visibleIn } from "./message-logic"
import "./overlay.css"

// Floating things. A popover and what is built on it (select, menu) closes on a press anywhere else and on Escape, and Escape
// closes it and nothing else (the settings screen leaves on Escape unless something inside handled it). Escape belongs to the
// layer on top (`layers.ts`): a select inside a panel closes before the panel does, and an inline confirmation inside a panel
// before either. A dialog is modal: the keyboard stays inside it, Escape and the scrim close it, focus goes back to what
// opened it.

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** The gap between an anchored panel and what it is anchored to, and what it keeps clear of the window's edge (px). */
const ANCHOR_GAP = 8

const ANCHOR_MARGIN = 12

/** How long a guarded confirmation stays dead after it is armed, by default (ms). */
const ARM_MS = 900

type Role = JSX.HTMLAttributes<HTMLElement>["role"]

/** Where an anchored panel hangs from: the rectangle of whatever it belongs to, in window coordinates. */
export type AnchorRect = Pick<DOMRect, "left" | "right" | "top" | "bottom">

export type PopoverProps = {
  open: boolean
  onClose: () => void
  trigger: JSX.Element
  align?: "start" | "end"
  children: JSX.Element
  /** Which element inside takes focus when it opens; `false` leaves the focus where it is. */
  focus?: string | false
  /** Above or below the trigger (or the anchor). Default below. An anchored panel flips when it does not fit. */
  placement?: Placement
  /**
   * Hangs the panel from coordinates instead of from its own trigger: `"trigger"` (the trigger's box), a rectangle, or a
   * function that returns one (called when the panel opens, on scroll and when the window resizes). The panel then lives in
   * the Quiet root as a fixed layer, clamped into the window, so a card that clips its overflow cannot cut it off.
   */
  anchor?: "trigger" | AnchorRect | (() => AnchorRect | undefined)
  /**
   * `menu` (default) is a small list; `panel` is the roomy surface of the place, pull request and repository popovers; `bar` is a
   * row of a button or two that is as wide as they are (the bar over a selection).
   */
  surface?: "menu" | "panel" | "bar"
  /** The width of a panel: 340, 380 or `"auto"`. */
  width?: 340 | 380 | "auto"
  role?: Role
  label?: string
  quiet?: string
  /**
   * Escape was pressed while this is the top layer. Return `true` when something inside took it (a confirmation that closed),
   * and the popover stays open; anything else closes it.
   */
  onEscape?: () => boolean | void
  /** Closes when the focus moves to something outside it. Off by default. */
  closeOnBlur?: boolean
  /** On a narrow window (up to 767px) the list becomes a sheet at the bottom of the window. Off by default. */
  sheet?: boolean
}

/** A panel anchored to its trigger. The trigger is yours; the panel shows while `open`. */
export function Popover(props: PopoverProps) {
  let root: HTMLDivElement | undefined
  let pop: HTMLDivElement | undefined
  const [pos, setPos] = createSignal<Position>()
  const [room, setRoom] = createSignal<number>()

  const anchored = () => props.anchor !== undefined
  const placement = () => pos()?.placement ?? props.placement ?? "bottom"
  const inside = (node: Node) => !!root?.contains(node) || !!pop?.contains(node)
  const focusTrigger = () => root?.querySelector<HTMLElement>("button, a[href], [tabindex]:not([tabindex='-1'])")?.focus()

  const layer: Layer = {
    contains: inside,
    escape: () => {
      if (props.onEscape?.() === true) return

      props.onClose()
      focusTrigger()
    },
  }

  createEffect(() => {
    if (!props.open) return

    const away = (event: PointerEvent) =>
      event.target instanceof Node && !inside(event.target) && !insideLayerAbove(layer, event.target) && props.onClose()

    const off = pushLayer(layer)

    document.addEventListener("pointerdown", away)
    onCleanup(() => {
      off()
      document.removeEventListener("pointerdown", away)
    })

    const focus = props.focus

    if (focus === false) return

    queueMicrotask(() => {
      // Something inside already took the focus as it mounted (an inline confirmation): it keeps it.
      if (pop && pop !== document.activeElement && pop.contains(document.activeElement)) return

      // By default the chosen option first (a selector list would return the first in document order), then any option or item.
      const target =
        focus === undefined
          ? (pop?.querySelector<HTMLElement>("[aria-selected='true']") ?? pop?.querySelector<HTMLElement>("[role='option'], [role='menuitem']"))
          : pop?.querySelector<HTMLElement>(focus)

      if (target) target.focus()
      else if (props.surface === "panel") pop?.focus({ preventScroll: true })
    })
  })

  const place = () => {
    const anchor = props.anchor
    const rect = anchor === "trigger" ? root?.getBoundingClientRect() : Predicate.isFunction(anchor) ? anchor() : anchor

    if (!rect || !pop) return

    const next = computePosition({
      anchor: rect,
      size: { width: pop.offsetWidth, height: pop.offsetHeight },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      placement: props.placement ?? "bottom",
      align: props.align ?? "end",
      gap: ANCHOR_GAP,
      margin: ANCHOR_MARGIN,
    })

    setPos(next)
    // A tall panel scrolls inside the room that is left on its side of the anchor, never past the window's edge.
    setRoom(next.placement === "top" ? rect.top - ANCHOR_GAP - ANCHOR_MARGIN : window.innerHeight - rect.bottom - ANCHOR_GAP - ANCHOR_MARGIN)
  }

  createEffect(() => {
    if (!props.open || !anchored()) return setPos(undefined)

    place()
    window.addEventListener("resize", place)
    window.addEventListener("scroll", place, true)

    const watch = typeof ResizeObserver === "undefined" || !pop ? undefined : new ResizeObserver(place)

    if (pop) watch?.observe(pop)
    onCleanup(() => {
      window.removeEventListener("resize", place)
      window.removeEventListener("scroll", place, true)
      watch?.disconnect()
    })
  })

  const leave = (event: FocusEvent) => {
    const next = event.relatedTarget

    if (props.closeOnBlur && props.open && next instanceof Node && !inside(next) && !insideLayerAbove(layer, next)) props.onClose()
  }

  const panel = () => (
    <div
      ref={pop}
      class="qk-pop"
      role={props.role}
      aria-label={props.label}
      tabindex={props.surface === "panel" ? -1 : undefined}
      data-align={props.align ?? "end"}
      data-placement={placement()}
      data-surface={props.surface ?? "menu"}
      data-width={props.width}
      data-anchored={anchored() ? "" : undefined}
      data-sheet={props.sheet ? "" : undefined}
      data-quiet={props.quiet}
      style={
        anchored()
          ? pos()
            ? {
                left: `${pos()!.left}px`,
                top: pos()!.top === undefined ? undefined : `${pos()!.top}px`,
                bottom: pos()!.bottom === undefined ? undefined : `${pos()!.bottom}px`,
                "--qk-pop-room": room() === undefined ? undefined : `${Math.max(0, room()!)}px`,
              }
            : { visibility: "hidden" }
          : undefined
      }
      onKeyDown={(event) => escapeOn(layer, event)}
      onFocusOut={leave}
    >
      {props.children}
    </div>
  )

  return (
    <div class="qk-pop-root" ref={root} onKeyDown={(event) => escapeOn(layer, event)} onFocusOut={leave}>
      {props.trigger}
      <Show when={props.open}>
        <Show when={anchored()} fallback={panel()}>
          <Portal mount={root?.closest<HTMLElement>(".q-root") ?? document.body} ref={(el) => el.classList.add("qk-portal")}>
            {panel()}
          </Portal>
        </Show>
      </Show>
    </div>
  )
}

/**
 * A bar that floats over text the person selected inside `scope` (the conversation), for what can be done with it (quote it into
 * the composer). It hangs above the selection's last line, shows once the drag ends (or as a keyboard selection changes), follows
 * a scroll and leaves when the selection collapses, scrolls out of `scope`, or on Escape. `accept` narrows which selections count
 * (the reply's text, not a button). A press on the bar keeps the selection. The bar is a popover anchored to the selection: it
 * clamps into the window and flips under the line when there is no room above. Tab from the selection moves the focus into the
 * bar; Escape or a press elsewhere closes it.
 */
export function SelectionToolbar(props: {
  scope: () => HTMLElement | undefined
  accept?: (range: Range) => boolean
  label: string
  quiet?: string
  /** The bar's buttons; `text` is the selected text, `done` collapses the selection and hides the bar. */
  children: (text: () => string, done: () => void) => JSX.Element
}) {
  const [range, setRange] = createSignal<Range>()
  let dragging = false
  let bar: HTMLDivElement | undefined
  // Where the focus was before Tab took it into the bar: it goes back there when the bar closes without a quote.
  let back: HTMLElement | undefined

  const rects = () => Array.from(range()?.getClientRects() ?? [])
  const anchor = () => selectionAnchor(rects())

  const read = () => {
    const root = props.scope()
    const selection = document.getSelection()

    if (!root || !selection || selection.isCollapsed || selection.rangeCount === 0) return setRange(undefined)

    const next = selection.getRangeAt(0)
    const inside = root.contains(next.commonAncestorContainer)

    if (!inside || !next.toString().trim() || (props.accept && !props.accept(next))) return setRange(undefined)

    setRange(next.cloneRange())
  }

  // The text as the browser copies it: line breaks between blocks, and nothing that does not select (a step's button). The
  // bar keeps the selection alive, so it is still there when a button reads it.
  const selectedText = () => {
    const selection = document.getSelection()

    return selection && !selection.isCollapsed ? selection.toString() : ""
  }

  const done = () => {
    document.getSelection()?.removeAllRanges()
    setRange(undefined)
  }

  onMount(() => {
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return
      dragging = true
      setRange(undefined)
    }

    // A cancelled pointer (the system took the gesture, a touch turned into a scroll) ends the drag like a release, so the bar
    // does not wait for a pointerup that never comes.
    const up = () => {
      if (!dragging) return
      dragging = false
      // The selection a click makes or clears settles after the pointer is up.
      requestAnimationFrame(read)
    }

    // Tab from a selection goes to the bar, the way the keyboard reaches what the bar offers. Tab inside the bar, or with the
    // focus in a field, is the browser's own.
    const tab = (event: KeyboardEvent) => {
      const active = document.activeElement
      const root = props.scope()
      const page = !active || active === document.body
      const state = { open: !!range() && !!bar, inBar: !!bar?.contains(active), elsewhere: !page && !root?.contains(active) }

      if (!bar || !tabsIntoBar(event, state)) return
      const first = bar.querySelector<HTMLElement>("button:not(:disabled), [tabindex]:not([tabindex='-1'])")

      if (!first) return
      // From the page itself the focus comes back to the focusable block that holds the selection (a message).
      const start = range()?.startContainer
      const holder = (start instanceof Element ? start : start?.parentElement)?.closest<HTMLElement>("[tabindex]")
      back = active instanceof HTMLElement && !page ? active : (holder ?? undefined)
      event.preventDefault()
      first.focus()
    }

    const change = () => !dragging && read()

    const scroll = () => {
      const root = props.scope()
      const line = anchor()

      if (root && line && !visibleIn(line, root.getBoundingClientRect())) setRange(undefined)
    }

    const root = props.scope()

    root?.addEventListener("pointerdown", down)
    root?.addEventListener("scroll", scroll, { passive: true })
    document.addEventListener("pointerup", up)
    document.addEventListener("pointercancel", up)
    document.addEventListener("selectionchange", change)
    document.addEventListener("keydown", tab, true)
    onCleanup(() => {
      root?.removeEventListener("pointerdown", down)
      root?.removeEventListener("scroll", scroll)
      document.removeEventListener("pointerup", up)
      document.removeEventListener("pointercancel", up)
      document.removeEventListener("selectionchange", change)
      document.removeEventListener("keydown", tab, true)
    })
  })

  return (
    <Popover
      open={range() !== undefined}
      onClose={() => {
        const restore = bar?.contains(document.activeElement) ? back : undefined

        setRange(undefined)
        restore?.focus({ preventScroll: true })
      }}
      trigger={null}
      anchor={anchor}
      placement="top"
      align="end"
      focus={false}
      role="toolbar"
      surface="bar"
      label={props.label}
      quiet={props.quiet}
    >
      {/* A press here must not move the selection the bar works on. */}
      <div ref={bar} class="qk-selection-bar" onMouseDown={(event) => event.preventDefault()}>
        {props.children(selectedText, done)}
      </div>
    </Popover>
  )
}

/** The look of a popover panel without the floating: a block that sits in the page (the inbox aside, the inspector). */
export function Panel(props: {
  as?: "div" | "aside" | "section" | "article" | "nav"
  label?: string
  role?: Role
  quiet?: string
  children?: JSX.Element
}) {
  return (
    <Dynamic component={props.as ?? "div"} class="qk-panel" role={props.role} aria-label={props.label} data-quiet={props.quiet}>
      {props.children}
    </Dynamic>
  )
}

/** Arrows, Home and End move the focus through the options of an open list. */
function listKeys(root: () => HTMLElement | undefined, selector: string) {
  return (event: KeyboardEvent) => {
    const list = Array.from(root()?.querySelectorAll<HTMLElement>(selector) ?? [])
    const at = list.findIndex((item) => item === document.activeElement)
    const next = moveIndex(event.key, at, list.length)

    if (next === undefined) return

    event.preventDefault()
    list[next]?.focus()
  }
}

export type SelectItem<T> = {
  value: T
  label: string
  /** A short tag on the right of the row. */
  note?: string
  /** A line under the label. */
  description?: string
  tone?: "warn"
}

/** Past this many choices a `filter` shows, so a long catalog stays reachable by keyboard. */
const FILTER_FROM = 10

type Row = { clear: boolean; label: string; note?: string; description?: string; tone?: "warn"; value?: string | number }

/**
 * A button that opens a list of choices: the chosen one is marked, arrows move, Home and End jump, Enter or Space picks,
 * Escape closes. A closed one opens on ArrowDown and ArrowUp too.
 *
 * A long list can carry a `filter` field. Then the keyboard stays in the field (a combobox): what is typed stays typed, the
 * arrows, Home and End move a highlight that the field names with `aria-activedescendant` (so Home and End do not move the
 * caret there), Enter picks the highlighted choice. Typing highlights the first matching choice, never the `clear` entry; with
 * no match nothing is highlighted and Enter does nothing. A short list has no field and the options themselves take the focus.
 * `clear` adds a first entry that removes the setting.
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
  /** Above or below the button. Default below. */
  placement?: Placement
  /** `field` (default) is the grey button of a form row; `chip` is an outlined chip with an icon, a mono tail and a caret. */
  trigger?: "field" | "chip"
  /** Chip only: an icon before the label. */
  icon?: JSX.Element
  /** Chip only: a mono tail after the label (a branch, a number). */
  tail?: string
  /** The button warns (a risky mode is chosen). */
  tone?: "warn"
  /** On a narrow window the list becomes a sheet at the bottom. Off by default. */
  sheet?: boolean
  defaultOpen?: boolean
}) {
  const id = createUniqueId()
  const [open, setOpen] = createSignal(props.defaultOpen ?? false)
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
  const rows = (): Row[] => [...(props.clear ? [{ clear: true, label: props.clear.label }] : []), ...shown().map((item) => ({ clear: false, ...item }))]
  const rowID = (index: number) => `${id}-${index}`

  const close = () => {
    setOpen(false)
    setText("")
  }

  const pick = (row: Row) => {
    close()
    box?.querySelector<HTMLElement>("button")?.focus()

    if (row.clear) return props.clear?.onClear()

    if (row.value === props.value) return

    // SAFETY: `row.clear` is false here, so the row was spread from an item of `props.items` and its value is that item's `T`.
    props.onChange(row.value as T)
  }

  const start = () => {
    const at = rows().findIndex((row) => !row.clear && row.value === props.value)

    setActive(Math.max(0, at))
  }

  const show = () => (start(), setOpen(true))

  if (props.defaultOpen) start()

  const onField = (event: KeyboardEvent) => {
    const next = moveIndex(event.key, active(), rows().length)

    if (next !== undefined) {
      event.preventDefault()
      setActive(next)
    } else if (event.key === "Enter") {
      event.preventDefault()
      const row = rows()[active()]

      if (row) pick(row)
    }
  }

  createEffect(() => {
    if (open() && filtered()) document.getElementById(rowID(active()))?.scrollIntoView?.({ block: "nearest" })
  })

  const chip = () => props.trigger === "chip"

  return (
    <div ref={box} data-select="" onKeyDown={filtered() ? undefined : listKeys(() => box, "[role='option']")}>
      <Popover
        open={open()}
        onClose={close}
        align={props.align}
        placement={props.placement}
        sheet={props.sheet}
        focus={filtered() ? "input" : undefined}
        trigger={
          <button
            type="button"
            class="qk-select-trigger"
            data-variant={chip() ? "chip" : undefined}
            data-tone={props.tone}
            data-action={props.action}
            data-quiet={props.quiet}
            data-mono={props.mono ? "" : undefined}
            disabled={props.disabled}
            aria-haspopup="listbox"
            aria-expanded={open()}
            aria-controls={open() ? id : undefined}
            aria-label={props.label}
            onClick={() => (open() ? close() : show())}
            onKeyDown={(event) => {
              if (!opensOnKey(event.key, open())) return

              event.preventDefault()
              event.stopPropagation()
              show()
            }}
          >
            <Show when={chip() && props.icon}>
              <span class="qk-select-icon" aria-hidden="true">
                {props.icon}
              </span>
            </Show>
            <Show when={chip()} fallback={current()}>
              <span class="qk-select-label">{current()}</span>
            </Show>
            <Show when={chip() && props.tail}>
              <span class="qk-select-tail">{props.tail}</span>
            </Show>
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
              aria-activedescendant={active() >= 0 && active() < rows().length ? rowID(active()) : undefined}
              data-width="fill"
              autocomplete="off"
              spellcheck={false}
              value={text()}
              onInput={(event) => {
                setText(event.currentTarget.value)
                // The first match, never the entry that clears the setting; nothing when nothing matches.
                setActive(firstChoice(rows()))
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
                  data-tone={row.tone}
                  data-active={filtered() && active() === index() ? "" : undefined}
                  aria-selected={!row.clear && row.value === props.value}
                  onClick={() => pick(row)}
                >
                  <Show when={row.description} fallback={row.label}>
                    <span class="qk-option-text">
                      {row.label}
                      <span class="qk-option-desc">{row.description}</span>
                    </span>
                  </Show>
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

/** The outlined chip that opens a menu: an icon, a label, a mono tail, a caret. For `Menu`; `Select` has it as `trigger="chip"`. */
export function ChipTrigger(
  props: Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
    label: string
    icon?: JSX.Element
    tail?: string
    tone?: "warn"
    /** The popup is open (`aria-expanded`); left out for a chip that opens a dialog of its own, which has no such state. */
    expanded?: boolean
    quiet?: string
    popup?: "menu" | "listbox" | "dialog"
    /** The chip fills its cell and keeps the caret at the far end (a field-like trigger in a form row). */
    fill?: boolean
    /** The label is a branch, a path, an id: the mono face. */
    mono?: boolean
  },
) {
  const [own, rest] = splitProps(props, ["label", "icon", "tail", "tone", "expanded", "quiet", "popup", "fill", "mono"])

  return (
    <button
      {...rest}
      type="button"
      class="qk-select-trigger"
      data-variant="chip"
      data-tone={own.tone}
      data-quiet={own.quiet}
      data-fill={own.fill ? "" : undefined}
      data-mono={own.mono ? "" : undefined}
      aria-haspopup={own.popup ?? "menu"}
      aria-expanded={own.expanded}
    >
      <Show when={own.icon}>
        <span class="qk-select-icon" aria-hidden="true">
          {own.icon}
        </span>
      </Show>
      <span class="qk-select-label">{own.label}</span>
      <Show when={own.tail}>
        <span class="qk-select-tail">{own.tail}</span>
      </Show>
      <span class="qk-select-caret" aria-hidden="true">
        ▾
      </span>
    </button>
  )
}

/** A list of actions under a button. A closed one opens on ArrowDown and ArrowUp from its button. */
export function Menu(props: {
  label: string
  trigger: (state: { open: boolean; toggle: () => void }) => JSX.Element
  items: readonly ({ label: string; onSelect: () => void; tone?: "danger" | "warn"; disabled?: boolean } | "divider")[]
  align?: "start" | "end"
  placement?: Placement
  /** `trigger`: the list hangs from the trigger's coordinates (fixed), so a scrolling or clipping parent (the sidebar) does not cut it. */
  anchor?: "trigger"
  sheet?: boolean
  defaultOpen?: boolean
  /** Told when the list opens or closes (a row keeps its actions visible while its menu is open). */
  onOpenChange?: (open: boolean) => void
}) {
  const [open, setOpenState] = createSignal(props.defaultOpen ?? false)
  const setOpen = (next: boolean) => {
    setOpenState(next)
    props.onOpenChange?.(next)
  }
  let box: HTMLDivElement | undefined

  const keys = listKeys(() => box, "[role='menuitem']:not(:disabled)")

  return (
    <div
      ref={box}
      onKeyDown={(event) => {
        const button = event.target instanceof Element ? event.target.closest("button") : null

        if (button && !event.defaultPrevented && opensOnKey(event.key, open()) && !button.closest("[role='menu']")) {
          event.preventDefault()
          setOpen(true)
        } else keys(event)
      }}
    >
      <Popover
        open={open()}
        onClose={() => setOpen(false)}
        align={props.align}
        placement={props.placement}
        anchor={props.anchor}
        sheet={props.sheet}
        trigger={props.trigger({ open: open(), toggle: () => setOpen(!open()) })}
      >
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

/** Keeps Tab inside a panel. */
function trap(panel: () => HTMLElement | undefined) {
  return (event: KeyboardEvent) => {
    if (event.key !== "Tab") return

    const list = Array.from(panel()?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    const last = list.length - 1

    if (last < 0) return event.preventDefault()

    const active = list.findIndex((item) => item === document.activeElement)

    if (event.shiftKey && active <= 0) {
      event.preventDefault()
      list[last]?.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      list[0]?.focus()
    }
  }
}

type DialogProps = {
  open: boolean
  title: string
  /** A sentence under the title; the dialog is described by it. */
  description?: string
  onClose: () => void
  width?: "wide"
  children?: JSX.Element
  actions?: JSX.Element
  quiet?: string
  /**
   * Only the panel: no scrim of its own, no layer of its own. For a dialog the app's dialog stack already holds (`showConfirm`),
   * which supplies the backdrop, Escape and the return of focus. Read once, not reactive.
   */
  embedded?: boolean
  /**
   * `false`: Escape and a click on the scrim do not close it (something is running that must not be interrupted); the key is
   * still taken, so it does not reach whatever is under the dialog. Only a button inside can close it.
   */
  dismissable?: boolean
}

export function Dialog(props: DialogProps) {
  return (
    <Show when={props.open}>
      <DialogBody {...props}>{props.children}</DialogBody>
    </Show>
  )
}

function DialogBody(props: DialogProps) {
  const id = createUniqueId()
  let panel!: HTMLDivElement
  const opener = !props.embedded && document.activeElement instanceof HTMLElement ? document.activeElement : undefined
  const actions = resolve(() => props.actions)

  const dismissable = () => props.dismissable !== false
  const layer: Layer = { contains: (node) => panel.contains(node), escape: () => void closeIfDismissable(dismissable(), props.onClose) }
  // In the app's dialog stack: its backdrop click goes through the layer context.
  const stack = props.embedded ? useDialogLayer() : undefined

  createEffect(() => stack?.setBackdropDismiss(dismissable()))

  // A dialog that cannot be dismissed keeps the focus inside, so the stack's Escape (it ignores a target that owns the key)
  // meets the panel, not the page behind it.
  createEffect(() => {
    if (!props.embedded || dismissable() || !panel) return

    if (!panel.contains(document.activeElement)) panel.focus()
  })

  onMount(() => {
    const first = panel.querySelector<HTMLElement>("[data-autofocus]:not(:disabled)") ?? panel.querySelector<HTMLElement>(FOCUSABLE)

    ;(first ?? panel).focus()

    if (!props.embedded) onCleanup(pushLayer(layer))
  })
  onCleanup(() => opener?.isConnected && opener.focus())

  const body = (
    <div
      ref={panel}
      class="qk-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby={id}
      aria-describedby={props.description ? `${id}-description` : undefined}
      tabindex="-1"
      data-width={props.width}
      data-embedded={props.embedded ? "" : undefined}
      data-owns-escape={props.embedded && !dismissable() ? "" : undefined}
      data-quiet={props.quiet}
      onKeyDown={props.embedded ? (event) => (embeddedEscape(dismissable(), event), trap(() => panel)(event)) : undefined}
    >
      <h2 class="qk-dialog-title" id={id}>
        {props.title}
      </h2>
      <Show when={props.description}>
        <p class="qk-dialog-description" id={`${id}-description`}>
          {props.description}
        </p>
      </Show>
      <div class="qk-dialog-body">{props.children}</div>
      <Show when={actions()}>
        <div class="qk-dialog-actions">{actions()}</div>
      </Show>
    </div>
  )

  return props.embedded ? (
    body
  ) : (
    <div
      class="qk-scrim"
      onPointerDown={(event) => event.target === event.currentTarget && closeIfDismissable(dismissable(), props.onClose)}
      onKeyDown={(event) => (escapeOn(layer, event), trap(() => panel)(event))}
    >
      {body}
    </div>
  )
}

export type ConfirmProps = {
  open: boolean
  title: string
  /** A sentence under the title. */
  description?: string
  confirmLabel?: string
  cancelLabel: string
  danger?: boolean
  loading?: boolean
  onConfirm: () => void
  onCancel: () => void
  children?: JSX.Element
  quiet?: string
  /** `data-quiet` of the two buttons. */
  confirmQuiet?: string
  cancelQuiet?: string
  /** The confirming button is dead (a wait that is not the arming one). */
  confirmDisabled?: boolean
  /** The cancelling button is dead (something is running that Cancel must not interrupt). */
  cancelDisabled?: boolean
  /**
   * The confirming button stays dead for `armMs` after the dialog opens with this on, and again every time it turns on: a
   * double click or a held Enter must not reach the dangerous answer. Turning it on while the dialog is up also puts the focus
   * back on the safe button.
   */
  armed?: boolean
  armMs?: number
  /** One button, the cancelling one, labelled `cancelLabel`: a notice to acknowledge. */
  single?: boolean
  /** Not a modal: a block in the flow of the page, `role="alertdialog"`, focus on the safe button, Escape cancels. */
  inline?: boolean
  /** See `Dialog`. */
  embedded?: boolean
}

/** The question before something that cannot be taken back. Cancel has focus, not the dangerous answer. */
export function Confirm(props: ConfirmProps) {
  const [waiting, setWaiting] = createSignal(false)
  let cancel: HTMLButtonElement | undefined
  let armedBefore = false

  createEffect(() => {
    if (!props.open || !props.armed) {
      armedBefore = false

      return setWaiting(false)
    }

    setWaiting(true)
    onCleanup(startArm(props.armMs ?? ARM_MS, () => setWaiting(false)))

    // The same button now means something else: the safe answer gets the focus, and the new meaning has to wait.
    if (!armedBefore && cancel?.isConnected) queueMicrotask(() => cancel?.focus())

    armedBefore = true
  })

  const actions = () => (
    <>
      <Button ref={(el: HTMLButtonElement) => (cancel = el)} data-autofocus disabled={props.cancelDisabled} quiet={props.cancelQuiet} onClick={props.onCancel}>
        {props.cancelLabel}
      </Button>
      <Show when={!props.single}>
        <Button
          variant={props.danger ? "danger" : "primary"}
          loading={props.loading}
          disabled={props.confirmDisabled || waiting()}
          quiet={props.confirmQuiet}
          onClick={props.onConfirm}
        >
          {props.confirmLabel}
        </Button>
      </Show>
    </>
  )

  return (
    <Show
      when={props.inline}
      fallback={
        <Dialog
          open={props.open}
          title={props.title}
          description={props.description}
          onClose={props.onCancel}
          dismissable={!props.cancelDisabled}
          quiet={props.quiet}
          embedded={props.embedded}
          actions={actions()}
        >
          {props.children}
        </Dialog>
      }
    >
      <Show when={props.open}>
        <InlineConfirm title={props.title} description={props.description} quiet={props.quiet} onCancel={props.onCancel} dismissable={!props.cancelDisabled} actions={actions()}>
          {props.children}
        </InlineConfirm>
      </Show>
    </Show>
  )
}

function InlineConfirm(props: { title: string; description?: string; quiet?: string; onCancel: () => void; dismissable: boolean; actions: JSX.Element; children?: JSX.Element }) {
  const id = createUniqueId()
  let box!: HTMLElement
  const actions = resolve(() => props.actions)

  const layer: Layer = { contains: (node) => box.contains(node), escape: () => void closeIfDismissable(props.dismissable, props.onCancel) }

  onMount(() => {
    box.querySelector<HTMLElement>("[data-autofocus]")?.focus()
    onCleanup(pushLayer(layer))
  })

  return (
    <section
      ref={box}
      class="qk-confirm"
      role="alertdialog"
      aria-labelledby={id}
      aria-describedby={props.description ? `${id}-description` : undefined}
      data-quiet={props.quiet}
      onKeyDown={(event) => escapeOn(layer, event)}
    >
      <h3 class="qk-confirm-title" id={id}>
        {props.title}
      </h3>
      <Show when={props.description}>
        <p class="qk-confirm-description" id={`${id}-description`}>
          {props.description}
        </p>
      </Show>
      <Show when={props.children}>
        <div class="qk-confirm-body">{props.children}</div>
      </Show>
      <div class="qk-confirm-actions">{actions()}</div>
    </section>
  )
}

/**
 * The Quiet scope for something that is mounted outside the Quiet root (the app's dialog stack lives in the page, not in
 * the root): carries the theme and tokens down without drawing a box of its own.
 */
export function QuietScope(props: { children: JSX.Element }) {
  const theme = document.querySelector(".q-root[data-th]")?.getAttribute("data-th") ?? undefined

  return (
    <div class="q-root qk-scope" data-th={theme}>
      {props.children}
    </div>
  )
}

/** What `showConfirm` needs of the app's `useDialog()`. */
export type DialogHost = { show: (element: () => JSX.Element, onClose?: () => void) => void; close: () => void }

/**
 * A kit `Confirm` in the app's dialog stack (`useDialog().show`), for code that is not inside a component tree of the Quiet
 * root. The stack supplies the backdrop, Escape, the focus trap's neighbours and the return of focus; the kit supplies the
 * panel. `onCancel` runs once whether the person cancels, presses Escape or clicks the backdrop; `onConfirm` after the dialog
 * is closed.
 */
export function showConfirm(dialog: DialogHost, props: Omit<ConfirmProps, "open" | "inline" | "embedded" | "onConfirm" | "onCancel"> & { onConfirm: () => void | Promise<void>; onCancel?: () => void }) {
  // The stack tells `onClose` however the dialog closed, including after Remove: whoever answers first settles it.
  let settled = false

  const cancel = () => {
    if (settled) return

    settled = true
    props.onCancel?.()
  }

  const confirm = () => {
    if (settled) return

    settled = true
    dialog.close()
    void props.onConfirm()
  }

  return dialog.show(
    () => (
      <QuietScope>
        <Confirm
          {...props}
          open
          embedded
          onCancel={() => (cancel(), dialog.close())}
          onConfirm={confirm}
        />
      </QuietScope>
    ),
    cancel,
  )
}

