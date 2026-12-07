/**
 * The app is holding back from replacing an older service because a turn may still be running in it. The windows show
 * why and one button, "restart now", which stops that turn.
 */
export type Hold =
  | { readonly held: false }
  | {
      readonly held: true
      /** How many sessions are running, null when the service did not say. */
      readonly active: number | null
      /** `busy`: it reported running sessions. `unknown`: it is alive but did not say what it is doing. */
      readonly reason: "busy" | "unknown"
      /** `version`: another CLI. `settings`: this CLI, started with other privacy settings. `current`: it meets the requirement but the client replaces it anyway (a failed start). */
      readonly differs: "version" | "settings" | "current"
    }

export type HoldStore = ReturnType<typeof createHold>

/** How a `wait` ended: the user asked for the restart, the time passed, or the caller gave up. */
export type Waited = "restart" | "timeout" | "aborted"

export function createHold(onChange: (hold: Hold) => void) {
  let current: Hold = { held: false }
  let waiting: ((answer: Waited) => void) | undefined
  // A click that lands while the service is being looked at (no `wait` pending) is kept for the next `wait`.
  let restartRequested = false
  // Who shows the hold now. A look that was superseded must not clear the hold a newer one put up.
  let holder: symbol | undefined
  // Looks at an incumbent that is not yet understood are in flight; quitting then must not stop a service nobody knows is idle.
  let examining = 0

  const set = (next: Hold) => {
    const changed =
      next.held !== current.held ||
      (next.held &&
        current.held &&
        (next.active !== current.active || next.reason !== current.reason || next.differs !== current.differs))

    current = next

    if (changed) onChange(next)
  }

  return {
    state: () => current,

    /** Shows the hold, or updates what it says. */
    hold: (next: Omit<Extract<Hold, { held: true }>, "held">, by?: symbol) => {
      holder = by
      set({ held: true, ...next })
    },

    /**
     * Whether an incumbent service is being looked at and not yet known to be idle or gone. A quit then leaves it
     * alone, as it does for a held one: it may be running a turn this app never adopted.
     */
    examining: () => examining > 0,

    /** Marks the start of a look at the incumbent; the returned function ends it (once). */
    examine: () => {
      examining += 1
      let ended = false

      return () => {
        if (ended) return
        ended = true
        examining -= 1
      }
    },

    /** Clears the hold, and with it a restart nobody took. */
    release: (by?: symbol) => {
      // Another look holds now: leave its hold and the restart the user may be asking for.
      if (by !== undefined && holder !== undefined && holder !== by) return

      holder = undefined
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
