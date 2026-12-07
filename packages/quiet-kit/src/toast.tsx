import { createComputed, createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show, untrack, type Accessor, type JSX } from "solid-js"
import { prefersReducedMotion } from "@opencode/ui/motion"
import { registerToastHost, type ToastHost, type ToastHostMessage, type ToastHostToast } from "@opencode/ui/toast"
import { Button } from "./controls"
import { CircleCheckIcon, CircleCrossIcon, CloseIcon } from "./icons"
import { openLayers } from "./layers"
import { IconButton } from "./shell"
import { Notice } from "./surfaces"
import { pauseCountdown, startCountdown, stackLayout, toastDuration, toastTakesEscape, toastTone, type Countdown, type StackSlot } from "./toast-logic"
import "./toast.css"

// The stack of toasts, drawn by the kit. `ToastHost` registers with the toast engine of `@opencode/ui/toast` (`showToast`,
// `toaster`), so callers keep their API and get the Quiet look: a message is a `Notice` with a close button and its actions, a
// custom toast (`toaster.show`) is its caller's content in the same surface. The toasts pile up in the corner, the newest in front
// and the two before it showing their edge behind; hovering or focusing the pile opens it into a column and stops every timer.
// Escape closes the message that has focus and nothing else: a custom toast is its caller's, and stays until the caller ends it.

type Phase = "entering" | "open" | "leaving"

type Item = {
  id: number
  toast: Accessor<ToastHostToast>
  setToast: (toast: ToastHostToast) => void
  phase: Accessor<Phase>
  setPhase: (phase: Phase) => void
  /** Bumps each time the same toast is shown again: its time starts over. */
  runs: Accessor<number>
  restart: () => void
  /** How tall the toast is when it stands whole (the pile folds the ones behind to the front one's height). */
  height: Accessor<number>
  setHeight: (height: number) => void
}

const createItem = (toast: ToastHostToast): Item => {
  const [current, setToast] = createSignal(toast)
  const [phase, setPhase] = createSignal<Phase>("entering")
  const [runs, setRuns] = createSignal(0)
  const [height, setHeight] = createSignal(0)

  return { id: toast.id, toast: current, setToast: (next) => setToast(() => next), phase, setPhase, runs, restart: () => setRuns((count) => count + 1), height, setHeight }
}

/** The same host, whose methods read signals without tracking them. */
const untracked = (host: ToastHost): ToastHost => ({
  show: (toast) => untrack(() => host.show(toast)),
  dismiss: (id) => untrack(() => host.dismiss(id)),
  pulse: (id) => untrack(() => host.pulse(id)),
  live: () => untrack(() => host.live()),
  clear: () => untrack(() => host.clear()),
})

export type ToastHostProps = {
  /** The name of the region of toasts for a screen reader ("Notifications"). */
  label: string
  /** The name of a toast's close button ("Dismiss"). */
  dismissLabel: string
  /** The color scheme the toasts wear. The host sits outside the Quiet root, so it carries the scheme itself. */
  scheme?: "dark" | "light"
}

/** Draws the toasts of `showToast` and `toaster` for as long as it is mounted. Mount it once, anywhere: it positions itself. */
export function ToastHost(props: ToastHostProps) {
  let root: HTMLDivElement | undefined
  const [items, setItems] = createSignal<readonly Item[]>([])
  const [hovering, setHovering] = createSignal(0)
  // The pile stays open a moment after the pointer leaves a toast, so crossing the gap between two does not fold it.
  const [lingering, setLingering] = createSignal(false)
  const [focused, setFocused] = createSignal(false)
  // The space between two toasts when the pile is open: the list's own row gap, read once it is on screen.
  const [gap, setGap] = createSignal(12)
  const [hidden, setHidden] = createSignal(typeof document !== "undefined" && document.hidden)
  // What had focus before it went into the stack: where it goes back when the last toast leaves.
  let before: HTMLElement | undefined
  let linger: ReturnType<typeof setTimeout> | undefined
  let touching = 0

  const open = () => hovering() > 0 || lingering() || focused()
  const paused = () => open() || hidden()
  const layout = createMemo(() => stackLayout(items().map((item) => ({ id: item.id, height: item.height(), leaving: item.phase() === "leaving" })), gap()))
  const find = (id: number) => items().find((item) => item.id === id)

  const touch = (on: boolean) => {
    touching = Math.max(0, touching + (on ? 1 : -1))
    setHovering(touching)
    clearTimeout(linger)

    if (on) return void setLingering(false)

    if (touching === 0) {
      setLingering(true)
      linger = setTimeout(() => setLingering(false), 160)
    }
  }

  // Focus that sat in a toast that is gone must not keep the pile open: every timer would stand still for good.
  const remove = (id: number) => {
    setItems((all) => all.filter((item) => item.id !== id))
    setFocused(!!root?.contains(document.activeElement))
  }

  // Focus does not fall to the page when the toast that had it goes: it moves to a toast that stays, or back to where it was.
  const keepFocus = (id: number) => {
    const element = root?.querySelector<HTMLElement>(`[data-toast-id="${id}"]`)

    if (!element || !element.contains(document.activeElement)) return

    const next = [...(root?.querySelectorAll<HTMLElement>(".qk-toast-slot[data-shown] .qk-toast:not([data-phase='leaving'])") ?? [])].findLast(
      (toast) => toast !== element,
    )

    if (next) next.focus({ preventScroll: true })
    else if (before?.isConnected) before.focus({ preventScroll: true })
    else (document.activeElement as HTMLElement | null)?.blur()
  }

  const leave = (id: number) => {
    const item = find(id)

    if (!item || item.phase() === "leaving") return

    keepFocus(id)
    item.setPhase("leaving")

    // Reduced motion draws no transition, and a toast waiting behind the visible ones has no place to fold from.
    if (prefersReducedMotion() || !layout().slots.get(id)?.shown) remove(id)
  }

  /** The toast closed on its own: tell the engine. */
  let registration: ReturnType<typeof registerToastHost> | undefined

  const close = (id: number, reason: "dismissed" | "timeout") => {
    leave(id)
    registration?.closed(id, reason)
  }

  // `showToast` is called from effects all over the app: reading the stack here must not subscribe the caller to it.
  const host: ToastHost = untracked({
    show(toast) {
      const existing = find(toast.id)

      if (existing) {
        existing.setToast(toast)
        existing.restart()

        return
      }

      setItems((all) => [...all, createItem(toast)])
    },
    dismiss(id) {
      if (id === undefined) return void items().forEach((item) => leave(item.id))

      leave(id)
    },
    pulse(id) {
      const element = root?.querySelector<HTMLElement>(`[data-toast-id="${id}"]`)

      if (!element || prefersReducedMotion()) return
      element.animate([{ scale: 1 }, { scale: 1.025 }, { scale: 1 }], { duration: 160, easing: "ease-out" })
    },
    live() {
      const open = items().filter((item) => item.phase() !== "leaving")

      return { ids: new Set(open.map((item) => item.id)), topmost: open.at(-1)?.id }
    },
    clear() {
      clearTimeout(linger)
      touching = 0
      setItems([])
      setHovering(0)
      setLingering(false)
      setFocused(false)
    },
  })

  // A toast that stops being shown (a fifth one pushes it back) takes its focus away with it: the focus goes to one that stays, and
  // it goes before the toast is hidden, since a hidden element drops the focus without a word.
  createComputed(
    on(
      () => new Set([...layout().slots].filter(([, slot]) => slot.shown).map(([id]) => id)),
      (now, was) => {
        if (!was) return

        for (const id of was) if (!now.has(id) && find(id)?.phase() !== "leaving") keepFocus(id)
      },
    ),
  )

  onMount(() => {
    const rows = root?.querySelector(".qk-toast-list") ? Number.parseFloat(getComputedStyle(root.querySelector(".qk-toast-list") as Element).rowGap) : NaN

    if (Number.isFinite(rows)) setGap(rows)

    registration = registerToastHost(host)

    const onVisibility = () => setHidden(document.hidden)

    document.addEventListener("visibilitychange", onVisibility)
    onCleanup(() => {
      document.removeEventListener("visibilitychange", onVisibility)
      clearTimeout(linger)
      registration?.unregister()
      registration = undefined
    })
  })

  const scheme = () => props.scheme ?? document.querySelector(".q-root[data-th]")?.getAttribute("data-th") ?? undefined

  return (
    <div class="q-root qk-scope" data-th={scheme()}>
      <div
        ref={root}
        class="qk-toasts"
        role="region"
        aria-label={props.label}
        aria-live="polite"
        aria-relevant="additions text"
        data-quiet="toasts"
        data-open={open() ? "" : undefined}
        // A modal dialog hides what is outside it from assistive tech, except what sits in the top layer; the toasts stay readable.
        data-kb-top-layer=""
        // The last toast to go hands focus back to what had it before.
        data-focus-scope=""
        onFocusIn={(event) => {
          if (!focused() && !(event.relatedTarget instanceof Node && root?.contains(event.relatedTarget))) {
            before = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : undefined
          }

          setFocused(true)
        }}
        onFocusOut={(event) => {
          if (!(event.relatedTarget instanceof Node && root?.contains(event.relatedTarget))) setFocused(false)
        }}
      >
        <ol class="qk-toast-list" role="list" style={{ "--qk-front": layout().front }}>
          <For each={items()}>
            {(item) => (
              <ToastView
                item={item}
                slot={layout().slots.get(item.id)}
                paused={paused()}
                dismissLabel={props.dismissLabel}
                onClose={close}
                onGone={remove}
                onHover={touch}
              />
            )}
          </For>
        </ol>
      </div>
    </div>
  )
}

function ToastView(props: {
  item: Item
  /** Where it stands; none while it leaves, and it stays where it was. */
  slot: StackSlot | undefined
  paused: boolean
  dismissLabel: string
  onClose: (id: number, reason: "dismissed" | "timeout") => void
  onGone: (id: number) => void
  onHover: (on: boolean) => void
}) {
  const { item } = props
  let slot: HTMLLIElement | undefined
  let hover = false
  let last: StackSlot = { index: 0, offset: 0, shown: true }
  const place = () => {
    if (props.slot) last = props.slot

    return last
  }

  // The time left counts down only while the toast shows, nothing holds it, and it is not on its way out.
  createEffect(
    on(
      () => [item.runs(), toastDuration(item.toast())] as const,
      ([, ms]) => {
        if (ms === undefined) return

        let countdown: Countdown = { left: ms }
        let timer: ReturnType<typeof setTimeout> | undefined

        createEffect(() => {
          const running = place().shown && !props.paused && item.phase() === "open"

          if (!running) return
          countdown = startCountdown(countdown, performance.now())
          timer = setTimeout(() => props.onClose(item.id, "timeout"), countdown.left)
          onCleanup(() => {
            clearTimeout(timer)
            countdown = pauseCountdown(countdown, performance.now())
          })
        })
      },
    ),
  )

  // A transition that never ends (a hidden window, a stalled frame) must not leave the toast standing.
  createEffect(() => {
    if (item.phase() !== "leaving") return
    const timer = setTimeout(() => props.onGone(item.id), 400)

    onCleanup(() => clearTimeout(timer))
  })

  onMount(() => {
    // The first paint is the folded, transparent state; reading the layout commits it so the next state animates from it.
    void slot?.offsetHeight
    item.setPhase("open")
  })

  // A toast that left on a hover must not leave the stack held.
  onCleanup(() => {
    if (hover) props.onHover(false)
  })

  const frame = {
    id: item.id,
    leaving: () => item.phase() === "leaving",
    onSize: item.setHeight,
    onHover: (on: boolean) => {
      hover = on
      props.onHover(on)
    },
    onEscape: () => props.onClose(item.id, "dismissed"),
  }

  return (
    <li
      ref={slot}
      class="qk-toast-slot"
      data-phase={item.phase()}
      data-shown={place().shown ? "" : undefined}
      data-front={place().shown && place().index === 0 ? "" : undefined}
      // A toast that waits behind the shown ones is out of reach until it comes forward.
      inert={!place().shown}
      style={{ "--qk-i": place().index, "--qk-y": place().offset, "--qk-h": item.height() || undefined }}
      onTransitionEnd={(event) => {
        if (event.target instanceof Element && event.target.classList.contains("qk-toast") && event.propertyName === "opacity" && item.phase() === "leaving") {
          props.onGone(item.id)
        }
      }}
    >
      <Show when={messageOf(item.toast())} fallback={<CustomBody item={item} frame={frame} />}>
        {(message) => (
          <ToastFrame {...frame} tone={message().variant} closable>
            <MessageBody message={message()} dismissLabel={props.dismissLabel} onDismiss={() => props.onClose(item.id, "dismissed")} />
          </ToastFrame>
        )}
      </Show>
    </li>
  )
}

const messageOf = (toast: ToastHostToast) => (toast.kind === "message" ? toast : undefined)

type Frame = {
  id: number
  leaving: () => boolean
  /** The height the toast has when it stands whole. */
  onSize: (height: number) => void
  onHover: (on: boolean) => void
  onEscape: () => void
}

function CustomBody(props: { item: Item; frame: Frame }) {
  // The caller draws it once, under this toast's owner, and owns what changes inside it.
  const content = untrack(() => {
    const toast = props.item.toast()

    return toast.kind === "custom" ? toast.render({ toastId: toast.id }) : undefined
  })

  return (
    <ToastFrame {...props.frame} tone="default" custom>
      <div class="qk-toast-custom">{content}</div>
    </ToastFrame>
  )
}

function ToastFrame(
  props: Frame & {
    tone: "default" | "success" | "error" | "loading"
    custom?: boolean
    /** A message can be closed from the keyboard; a custom toast is its caller's. */
    closable?: boolean
    children: JSX.Element
  },
) {
  let toast: HTMLDivElement | undefined
  let body: HTMLDivElement | undefined

  // The pile folds the toasts behind the front one to its height and opens them to their own, so each says how tall it is whole.
  onMount(() => {
    if (!toast || !body || typeof ResizeObserver === "undefined") return

    const frame = () => toast.offsetHeight - toast.clientHeight
    // layout sizes: a box that is folded behind another is scaled, and its rectangle would be too
    const measure = () => props.onSize(body.offsetHeight + frame())
    const observer = new ResizeObserver(measure)

    measure()
    observer.observe(body)
    onCleanup(() => observer.disconnect())
  })

  return (
    <div
      ref={toast}
      class="qk-toast"
      data-toast-id={props.id}
      data-tone={props.tone}
      data-custom={props.custom ? "" : undefined}
      data-phase={props.leaving() ? "leaving" : "open"}
      aria-busy={props.tone === "loading" ? "true" : undefined}
      // The painted box of a floating surface, for its whole life including the exit: a native page view hides while it overlaps.
      data-floating-overlay=""
      tabIndex={props.closable && !props.leaving() ? 0 : undefined}
      inert={props.leaving()}
      onPointerEnter={() => props.onHover(true)}
      onPointerLeave={() => props.onHover(false)}
      onKeyDown={(event) => {
        if (!toastTakesEscape(event, { layers: openLayers(), modal: document.querySelector('[aria-modal="true"]') !== null, closable: !!props.closable })) return

        event.preventDefault()
        event.stopPropagation()
        props.onEscape()
      }}
    >
      <div ref={body} class="qk-toast-body">
        {props.children}
      </div>
    </div>
  )
}

function MessageBody(props: { message: ToastHostMessage; dismissLabel: string; onDismiss: () => void }) {
  const tone = () => toastTone(props.message.variant)
  // A toast with only a description says it as its headline.
  const title = () => props.message.title ?? props.message.description
  const description = () => (props.message.title ? props.message.description : undefined)

  return (
    <>
      <Notice
        tone={tone().notice}
        role={tone().role}
        // SAFETY: a function icon is a render function: Solid calls a function child under the toast's own owner, which is where
        // the caller made it for (`ToastOptions.icon`); the JSX type leaves function children out.
        icon={(props.message.icon ?? (tone().mark ? <ToastMark mark={tone().mark} /> : undefined)) as JSX.Element}
        title={title()}
        actions={
          props.message.actions.length > 0 ? (
            <For each={props.message.actions}>
              {(action) => (
                <Button size="sm" variant={action.variant === "primary" ? "inverse" : "ghost"} onClick={() => action.run()}>
                  {action.label}
                </Button>
              )}
            </For>
          ) : undefined
        }
      >
        {description()}
      </Notice>
      <IconButton size={24} label={props.dismissLabel} class="qk-toast-close" onClick={props.onDismiss}>
        <CloseIcon size={14} />
      </IconButton>
    </>
  )
}

function ToastMark(props: { mark: "success" | "error" | "loading" | undefined }) {
  return (
    <Show when={props.mark}>
      {(mark) => (
        <Show when={mark() === "loading"} fallback={mark() === "success" ? <CircleCheckIcon size={16} /> : <CircleCrossIcon size={16} />}>
          <span class="qk-toast-spin" aria-hidden="true">
            <span class="qk-spinner" />
          </span>
        </Show>
      )}
    </Show>
  )
}
