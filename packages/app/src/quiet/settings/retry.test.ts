import { describe, expect, test } from "bun:test"
import { whenAvailable } from "./retry"

// The client builds these from the wire; there is no constructor to call.
const rpcError = (type: string, message: string) => Object.fromEntries([["_tag", "RpcError"], ["type", type], ["message", message]])

const unavailable = rpcError("rpc.unavailable", "RPC is unavailable: molly.settings")

describe("whenAvailable", () => {
  test("asks again while the server has not loaded the RPC", async () => {
    let calls = 0

    const value = await whenAvailable(
      async () => {
        calls++

        if (calls < 3) throw unavailable

        return "ready"
      },
      { delayMs: 1 },
    )

    expect(value).toBe("ready")
    expect(calls).toBe(3)
  })

  test("gives up on a server that never gets it", async () => {
    let calls = 0

    const failed = whenAvailable(
      async () => {
        calls++
        throw unavailable
      },
      { attempts: 2, delayMs: 1 },
    )

    await expect(failed).rejects.toBe(unavailable)
    expect(calls).toBe(3)
  })

  test("does not retry any other failure", async () => {
    let calls = 0
    const other = rpcError("invalid", "no")

    const failed = whenAvailable(
      async () => {
        calls++
        throw other
      },
      { delayMs: 1 },
    )

    await expect(failed).rejects.toBe(other)
    expect(calls).toBe(1)
  })
})
