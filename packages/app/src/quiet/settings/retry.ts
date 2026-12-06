import { isRpcError, isRpcInternalError } from "@opencode/client/promise"

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * A server that has just started is not ready for the first calls in more than one way: it answers `rpc.unavailable` until
 * its plugins are loaded, an internal error while it is still starting, or the connection resets. The window restores
 * Settings at once, so asking again for a few seconds turns each of those into a page that loads a moment later. A real
 * answer (an RPC error the RPC itself defines: invalid, stale, forbidden) is not retried, and a server that never gets the
 * RPC (an older build, a remote one) still ends in the page's own error line.
 */
const transient = (failure: unknown) => (isRpcError(failure) ? failure.type === "rpc.unavailable" : true) || isRpcInternalError(failure)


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

/**
 * Asks until the server gives an answer, whatever the failure was. A server that has just started (a fresh install starts
 * its background service with the window) refuses, resets or times out the first calls in more ways than `rpc.unavailable`;
 * the first-run setup must not take the first refusal for "nothing to show". Gives up after `limitMs` and rethrows the last failure.
 */
export async function whenAnswered<T>(
  call: () => Promise<T>,
  options: { limitMs?: number; delayMs?: number; maxDelayMs?: number; now?: () => number } = {},
): Promise<T> {
  const now = options.now ?? Date.now
  const deadline = now() + (options.limitMs ?? 60_000)
  const first = options.delayMs ?? 400
  const max = options.maxDelayMs ?? 3_000

  for (let attempt = 0; ; attempt++) {
    try {
      return await call()
    } catch (failure) {
      if (now() >= deadline) throw failure

      await pause(Math.min(max, first * 2 ** Math.min(attempt, 4)))
    }
  }
}
