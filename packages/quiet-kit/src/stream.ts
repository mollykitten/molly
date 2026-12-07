import { createEffect, createMemo, createSignal, onCleanup, untrack, type Accessor } from "solid-js"
import { REVEAL, revealIdle, startReveal, stepReveal } from "./stream-logic"

// A streaming reply's text, at the pace a reader takes it in: the pace itself is `stream-logic.ts`, this only drives it from
// the display's frames. Each word that comes in fades in on its own (`qk-word-in` in `prose.css`), so the reveal moves a few
// words at a time and still reads as one flow.

/** Whether motion is reduced, by the same rule as the kit's CSS: the app's own setting (`data-motion`) first, then the system's. */
export function motionReduced() {
  if (typeof document === "undefined" || typeof matchMedia === "undefined") return false

  const motion = document.documentElement.dataset.motion

  if (motion === "reduce") return true

  if (motion === "full") return false

  return matchMedia("(prefers-reduced-motion: reduce)").matches
}

/**
 * The part of `text` to show while it streams. The text a block has when it mounts shows at once (history, a reply that was
 * already under way when the page opened); what comes in after catches up within about half a second. Once `live` is false
 * (the turn ended or was stopped) the whole text shows in the same update, and under reduced motion it always does.
 */
export function createSmoothText(text: Accessor<string>, live: Accessor<boolean>): Accessor<string> {
  let state = startReveal(untrack(text))
  const [revealed, setRevealed] = createSignal(state.text)
  let frame: number | undefined
  let last = 0
  let waited = 0

  const stop = () => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
  }

  const tick = (now: number) => {
    // A frame late after a hidden tab or a long task counts as a short one: the reveal does not leap.
    waited += Math.min(100, Math.max(0, now - last))
    last = now
    frame = undefined

    // Every few frames, not every frame: each step renders the markdown again, and a few words fading in at once read the same.
    if (waited >= REVEAL.cadence) {
      state = stepReveal(state, text(), waited)
      waited = 0
      setRevealed(state.text.slice(0, state.shown))
    }

    // Text that came in since the last step keeps the loop going even when the state says it is idle: a frame's own time can be
    // earlier than the moment the loop was asked for, so the first frame may not step at all.
    if (!revealIdle(state) || waited > 0 || state.text !== text()) frame = requestAnimationFrame(tick)
  }

  createEffect(() => {
    const value = text()

    if (!live() || motionReduced()) {
      stop()
      state = startReveal(value)
      setRevealed(value)

      return
    }

    if (frame !== undefined) return

    last = performance.now()
    waited = 0
    frame = requestAnimationFrame(tick)
  })

  onCleanup(stop)

  // The turn's end shows everything in the same update as the text that ends it, not a frame later.
  return createMemo(() => (!live() || motionReduced() ? text() : revealed()))
}
