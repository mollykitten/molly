import type { Endpoint } from "@opencode/client/service"
import { meetsRequirement, mismatchKind, type ServiceRequirement } from "./cli-version"
import { inspectIncumbent, takeoverAction, waitForIdleIncumbent, type Incumbent } from "./takeover"
import type { HoldStore } from "./takeover-hold"

export const DISPOSED_MESSAGE = "Background service is disposed"

/** The service about to be replaced is running a turn (or cannot say): nothing was stopped. */
class IncumbentBusy extends Error {}

/**
 * Runs `Service.ensure` so that a running service of another version (or with other privacy settings) is replaced only
 * once it is idle or the user chose to stop it, and never silently kept. Electron-free on purpose: the wiring is tested
 * with a fake service.
 *
 * Two looks guard the stop. The first waits (and shows the hold) until the service is idle. The second, `beforeReplace`,
 * runs inside `ensure` right before it stops the service, so what happens between the first look and the stop (the
 * client's own probe, its polling) is not a window for a turn to start. What is left is the client's own preparation of
 * the terminal handoff between that look and the signal: milliseconds, or up to its request timeout when the service is
 * slow to answer. A turn that starts there is still lost; a service cannot be asked to stop taking turns. The client's
 * recovery of a service that did not answer three times in a row does not pass the guard either: it cannot answer.
 */
export async function ensureService(input: {
  /** `undefined` only for a reused development server, which belongs to whoever started it. */
  readonly requirement: ServiceRequirement | undefined
  readonly file: string
  readonly hold: HoldStore
  /** Fires when the app quits or a newer attempt supersedes this one: nothing may be replaced after it. */
  readonly signal: AbortSignal
  readonly pollMs: number
  /** `Service.ensure`, with the version test and the guard to apply. */
  readonly run: (guard: { readonly beforeReplace: () => Promise<void> }) => Promise<Endpoint>
  readonly inspect?: typeof inspectIncumbent
  readonly onWaiting?: (incumbent: Incumbent) => void
  readonly onRestartRequested?: () => void
  readonly onIdle?: () => void
}): Promise<Endpoint> {
  const inspect = input.inspect ?? inspectIncumbent
  const requirement = input.requirement
  // Set once the guard refused a stop. The service the first look called "current" (it meets the requirement) is being
  // replaced anyway (the client's retry after a failed start does that), so from then on the wait looks at idleness only:
  // the hold shows, there is a pause between looks, and the user can restart it. Without this the loop would spin.
  let strict = false

  while (true) {
    if (input.signal.aborted) throw new Error(DISPOSED_MESSAGE)

    let userChose = false

    if (requirement) {
      const result = await waitForIdleIncumbent({
        inspect: () =>
          inspect({
            file: input.file,
            meets: strict ? () => false : (version) => meetsRequirement(requirement, version),
          }),
        hold: input.hold,
        pollMs: input.pollMs,
        signal: input.signal,
        onWaiting: input.onWaiting,
        differs: (running) => (meetsRequirement(requirement, running) ? "current" : mismatchKind(requirement, running)),
      })

      // The app is quitting or this attempt was replaced: nothing may be replaced now.
      if (result.outcome === "aborted") throw new Error(DISPOSED_MESSAGE)

      if (result.outcome === "restarted") {
        userChose = true
        input.onRestartRequested?.()
      } else if (result.waited) input.onIdle?.()
    }

    const beforeReplace = async () => {
      if (input.signal.aborted) throw new Error(DISPOSED_MESSAGE)

      // The user already chose to stop it, and a service that is not there to be replaced needs no look.
      if (userChose || !requirement) return

      const done = input.hold.examine()

      try {
        // Whatever the version, the question now is only whether it is idle: `meets` would let a "current" one pass.
        const incumbent = await inspect({ file: input.file, meets: () => false })

        if (input.signal.aborted) throw new Error(DISPOSED_MESSAGE)

        if (takeoverAction(incumbent) === "hold") throw new IncumbentBusy("The background service is running a turn")
      } finally {
        done()
      }
    }

    try {
      return await input.run({ beforeReplace })
    } catch (error) {
      // Back to waiting for it, with the hold showing.
      if (error instanceof IncumbentBusy) {
        strict = true

        continue
      }

      throw error
    }
  }
}
