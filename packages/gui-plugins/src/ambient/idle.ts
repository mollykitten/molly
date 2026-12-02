/** How long the window may stay hidden or unfocused before the live background stops drawing. */
export const AWAY_MS = 30_000

/**
 * Calls `pause` once the window has been hidden or unfocused for `delay` ms, and `resume` as soon as it is visible and
 * focused again (only after a `pause`). A short blur, such as a click into a dev tool, never pauses. Returns a disposer.
 */
export function watchAway(input: { pause: () => void; resume: () => void; delay?: number }): () => void {
  const delay = input.delay ?? AWAY_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  let paused = false

  const away = () => document.hidden || !document.hasFocus()

  const check = () => {
    clearTimeout(timer)
    timer = undefined

    if (!away()) {
      if (!paused) return

      paused = false
      input.resume()

      return
    }

    if (paused) return

    timer = setTimeout(() => {
      timer = undefined

      if (paused || !away()) return

      paused = true
      input.pause()
    }, delay)
  }

  window.addEventListener("blur", check)
  window.addEventListener("focus", check)
  document.addEventListener("visibilitychange", check)
  check()

  return () => {
    clearTimeout(timer)
    window.removeEventListener("blur", check)
    window.removeEventListener("focus", check)
    document.removeEventListener("visibilitychange", check)
  }
}
