import { describe, expect, test } from "bun:test"
import { whenAnswered, whenAvailable } from "./retry"

// The client builds these from the wire; there is no constructor to call.
const rpcError = (type: string, message: string) => Object.fromEntries([["_tag", "RpcError"], ["type", type], ["message", message]])

const unavailable = rpcError("rpc.unavailable", "RPC is unavailable: molly.settings")

describe("whenAvailable", () => {
  test("asks again after an internal error or a dropped connection, as a server that is still starting gives", async () => {
    let calls = 0
    const internal = Object.fromEntries([["_tag", "RpcInternalError"], ["type", "rpc.internal"], ["message", "Unknown error"]])

    const value = await whenAvailable(
      async () => {
        calls++

        if (calls === 1) throw internal
        if (calls === 2) throw new TypeError("fetch failed")

        return "ready"
      },
      { delayMs: 1 },
    )

    expect(value).toBe("ready")
    expect(calls).toBe(3)
  })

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

describe("whenAnswered", () => {
  test("asks again after any failure until the server answers", async () => {
    let calls = 0

    const value = await whenAnswered(
      async () => {
        calls++

        if (calls === 1) throw new TypeError("Failed to fetch")
        if (calls === 2) throw rpcError("internal", "starting")

        return "ready"
      },
      { delayMs: 1, maxDelayMs: 2 },
    )

    expect(value).toBe("ready")
    expect(calls).toBe(3)
  })

  test("gives up at the limit with the last failure", async () => {
    let clock = 0
    const last = new Error("down")

    const failed = whenAnswered(
      async () => {
        clock += 10
        throw last
      },
      { limitMs: 25, delayMs: 1, maxDelayMs: 1, now: () => clock },
    )

    await expect(failed).rejects.toBe(last)
  })
})
