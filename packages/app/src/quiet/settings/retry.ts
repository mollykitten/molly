import { isRpcError, isRpcInternalError } from "@opencode/client/promise"
import { Option, Schema } from "effect"

const decodeFailure = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.String }))

/** What a failed call says: an RPC error or an Error carries `message`; anything else is shown as it is. */
export const messageOf = (failure: Parameters<typeof decodeFailure>[0]) =>
  Option.match(decodeFailure(failure), { onNone: () => String(failure), onSome: (value) => value.message })

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * A server that has just started is not ready for the first calls in more than one way: it answers `rpc.unavailable` until
 * its plugins are loaded, an internal error while it is still starting, or the connection resets. The window restores
 * Settings at once, so asking again for a few seconds turns each of those into a page that loads a moment later. A real
 * answer (an RPC error the RPC itself defines: invalid, stale, forbidden) is not retried, and a server that never gets the
 * RPC (an older build, a remote one) still ends in the page's own error line.
 */
const transient = <Failure>(failure: Failure) => (isRpcError(failure) ? failure.type === "rpc.unavailable" : true) || isRpcInternalError(failure)


export async function whenAvailable<T>(call: () => Promise<T>, options: { attempts?: number; delayMs?: number } = {}): Promise<T> {
  const attempts = options.attempts ?? 10

  for (let attempt = 0; ; attempt++) {
    try {
      return await call()
    } catch (failure) {
      if (attempt >= attempts || !transient(failure)) throw failure

      await pause(options.delayMs ?? 800)
    }
  }
}

/** Waits `ms`, or less when `signal` aborts: the caller checks the signal after. */
const pauseFor = (ms: number, signal: AbortSignal | undefined) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve()

    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", done)
      resolve()
    }

    const timer = setTimeout(done, ms)

    signal?.addEventListener("abort", done, { once: true })
  })

/**
 * Asks until the server gives an answer. A server that has just started (a fresh install starts its background service with
 * the window) refuses, resets or times out the first calls in more ways than `rpc.unavailable`; the first-run setup must not
 * take the first refusal for "nothing to show". The failures that retry are the ones `whenAvailable` retries (a dropped
 * connection, `rpc.unavailable`, an internal error); an answer the RPC itself defines (invalid, forbidden) is final and is
 * thrown at once. The wait is bounded: at `limitMs` the last failure is thrown. `signal` cancels it (the owner went away):
 * the pause ends, no further call is made, and what is thrown is the signal's reason.
 */
export async function whenAnswered<T>(
  call: () => Promise<T>,
  options: { limitMs?: number; delayMs?: number; maxDelayMs?: number; now?: () => number; signal?: AbortSignal } = {},
): Promise<T> {
  const now = options.now ?? Date.now
  const signal = options.signal
  const deadline = now() + (options.limitMs ?? 60_000)
  const first = options.delayMs ?? 400
  const max = options.maxDelayMs ?? 3_000

  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw signal.reason

    try {
      const value = await call()

      // An answer that arrives after the owner went away is not for anyone.
      if (signal?.aborted) throw signal.reason

      return value
    } catch (failure) {
      if (signal?.aborted) throw signal.reason

      if (!transient(failure) || now() >= deadline) throw failure

      await pauseFor(Math.min(max, first * 2 ** Math.min(attempt, 4)), signal)
    }
  }
}
