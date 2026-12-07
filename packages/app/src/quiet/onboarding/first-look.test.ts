import { describe, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import type { OnboardingState } from "../claude-import/client"
import { createFirstLook, firstLookOf, type FirstLook } from "./first-look"

type Ask = { readonly client: string; readonly signal: AbortSignal; readonly answer: (state: OnboardingState) => void; readonly fail: () => void }

/** A server that answers when the test says so, and a record of what the look decided. */
function setup(start?: string) {
  const asks: Ask[] = []
  const decided: { look: FirstLook; client: string }[] = []
  const [client, setClient] = createSignal<string | undefined>(start)
  let dispose = () => {}

  createRoot((stop) => {
    dispose = stop
    createFirstLook({
      client,
      ask: (found, signal) =>
        new Promise<OnboardingState>((resolve, reject) => {
          asks.push({ client: found, signal, answer: resolve, fail: () => reject(new Error("no answer")) })
        }),
      decide: (look, found) => decided.push({ look, client: found }),
    })
  })

  return { asks, decided, setClient, dispose }
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe("firstLookOf", () => {
  test("a server that is done shows nothing, one with sessions offers the card, a new one opens the setup", () => {
    expect(firstLookOf({ done: true, at: 1 })).toBe("none")
    expect(firstLookOf({ done: false, existing: true })).toBe("card")
    expect(firstLookOf({ done: false })).toBe("setup")
    expect(firstLookOf({ done: false, existing: false })).toBe("setup")
  })
})

describe("createFirstLook", () => {
  test("asks once when the settings context is there from the start, and decides on the answer", async () => {
    const look = setup("ctx-1")

    expect(look.asks.map((ask) => ask.client)).toEqual(["ctx-1"])

    look.asks[0]?.answer({ done: false })
    await tick()

    expect(look.decided).toEqual([{ look: "setup", client: "ctx-1" }])
    look.dispose()
  })

  test("asks nothing until the settings context arrives, however late, then asks once", async () => {
    const look = setup()

    await tick()
    expect(look.asks).toEqual([])

    look.setClient("ctx-1")
    expect(look.asks.map((ask) => ask.client)).toEqual(["ctx-1"])

    look.asks[0]?.answer({ done: false })
    await tick()

    expect(look.decided).toEqual([{ look: "setup", client: "ctx-1" }])
    look.dispose()
  })

  test("does not ask again for the same context, and not at all once an answer decided", async () => {
    const look = setup("ctx-1")

    look.asks[0]?.answer({ done: false, existing: true })
    await tick()

    // The context is rebuilt, as it is when the server reconnects: the look is already taken.
    look.setClient("ctx-1")
    look.setClient("ctx-2")
    await tick()

    expect(look.asks.map((ask) => ask.client)).toEqual(["ctx-1"])
    expect(look.decided).toEqual([{ look: "card", client: "ctx-1" }])
    look.dispose()
  })

  test("a context that takes over while the first one is still asking wins; the earlier answer is dropped", async () => {
    const look = setup("ctx-1")

    look.setClient("ctx-2")

    expect(look.asks.map((ask) => ask.client)).toEqual(["ctx-1", "ctx-2"])
    expect(look.asks[0]?.signal.aborted).toBe(true)
    expect(look.asks[1]?.signal.aborted).toBe(false)

    // The earlier server answers after all (its ask had gone through already): it decides nothing.
    look.asks[0]?.answer({ done: false, existing: true })
    look.asks[1]?.answer({ done: false })
    await tick()

    expect(look.decided).toEqual([{ look: "setup", client: "ctx-2" }])
    look.dispose()
  })

  test("a server that never answers decides nothing, and the next context still gets its look", async () => {
    const look = setup("ctx-1")

    look.asks[0]?.fail()
    await tick()
    expect(look.decided).toEqual([])

    look.setClient("ctx-2")
    look.asks[1]?.answer({ done: true, at: 5 })
    await tick()

    expect(look.decided).toEqual([{ look: "none", client: "ctx-2" }])
    look.dispose()
  })

  test("the ask stops with its owner", () => {
    const look = setup("ctx-1")

    look.dispose()

    expect(look.asks[0]?.signal.aborted).toBe(true)
  })
})
