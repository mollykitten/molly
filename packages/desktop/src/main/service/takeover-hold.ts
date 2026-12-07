/**
 * The app is holding back from replacing an older service because a turn may still be running in it. The windows show
 * why and one button, "restart now", which stops that turn.
 */
export type Hold = { readonly held: false } | { readonly held: true; readonly active: number | null }

export type HoldStore = ReturnType<typeof createHold>

/** How a `wait` ended: the user asked for the restart, the time passed, or the caller gave up. */
export type Waited = "restart" | "timeout" | "aborted"

export function createHold(onChange: (hold: Hold) => void) {
  let current: Hold = { held: false }
  let waiting: ((answer: Waited) => void) | undefined
  // A click that lands while the service is being looked at (no `wait` pending) is kept for the next `wait`.
  let restartRequested = false

  const set = (next: Hold) => {
    const changed = next.held !== current.held || (next.held && current.held && next.active !== current.active)

    current = next

    if (changed) onChange(next)
  }

  return {
    state: () => current,

    /** Shows the hold, or updates how many sessions are running. */
    hold: (active: number | null) => set({ held: true, active }),

    /** Clears the hold, and with it a restart nobody took. */
    release: () => {
      restartRequested = false
      set({ held: false })
    },

    /** The user chose to restart the service now. Does nothing when nothing is held. */
    requestRestart: () => {
      if (!current.held) return false

      restartRequested = true
      waiting?.("restart")

      return true
    },

    /** Resolves when a restart is requested (also one asked for earlier), `ms` pass or `signal` fires. One at a time. */
    wait: (ms: number, signal?: AbortSignal) =>
      new Promise<Waited>((done) => {
        if (waiting) throw new Error("A hold is already waiting")

        if (restartRequested) return done("restart")

        if (signal?.aborted) return done("aborted")

        const finish = (answer: Waited) => {
          clearTimeout(timer)
          signal?.removeEventListener("abort", aborted)
          waiting = undefined
          done(answer)
        }

        const aborted = () => finish("aborted")
        const timer = setTimeout(() => finish("timeout"), ms)

        waiting = finish
        signal?.addEventListener("abort", aborted, { once: true })
      }),
  }
}
