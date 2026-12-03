import { isRpcError } from "@opencode/client/promise"

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * A server that has just started answers `rpc.unavailable` until its plugins are loaded, and the window restores
 * Settings at once. Asking again for a few seconds turns that into a page that loads a moment later; a server that
 * never gets the RPC (an older build, a remote one) still ends in the page's own error line.
 */
export async function whenAvailable<T>(call: () => Promise<T>, options: { attempts?: number; delayMs?: number } = {}): Promise<T> {
  const attempts = options.attempts ?? 10

  for (let attempt = 0; ; attempt++) {
    try {
      return await call()
    } catch (failure) {
      if (attempt >= attempts || !isRpcError(failure) || failure.type !== "rpc.unavailable") throw failure

      await pause(options.delayMs ?? 800)
    }
  }
}
