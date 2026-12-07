import { describe, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import type { OnboardingState } from "../claude-import/client"
import { createFirstLook, firstLookOf, retryDelay, type FirstLook } from "./first-look"

/** A settings context. The window builds a new one each time the server reconnects, so equal names are still new contexts. */
type Ctx = { readonly name: string }

type Ask = { readonly client: string; readonly signal: AbortSignal; readonly answer: (state: OnboardingState) => void; readonly fail: () => void }

const ctx = (name: string): Ctx => ({ name })

/** A server that answers when the test says so, and a record of what the look decided. Retries wait no time. */
function setup(start?: Ctx) {
  const asks: Ask[] = []
  const decided: { look: FirstLook; client: string }[] = []
  const [client, setClient] = createSignal<Ctx | undefined>(start)
  let dispose = () => {}

  createRoot((stop) => {
    dispose = stop
    createFirstLook({
      client,
      ask: (found, signal) =>
        new Promise<OnboardingState>((resolve, reject) => {
          asks.push({ client: found.name, signal, answer: resolve, fail: () => reject(new Error("no answer")) })
        }),
      decide: (look, found) => decided.push({ look, client: found.name }),
      retryDelay: () => 0,
    })
  })

  return { asks, decided, setClient, dispose }
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 5))

describe("firstLookOf", () => {
  test("a server that is done shows nothing, one with sessions offers the card, a new one opens the setup", () => {
    expect(firstLookOf({ done: true, at: 1 })).toBe("none")
    expect(firstLookOf({ done: false, existing: true })).toBe("card")
    expect(firstLookOf({ done: false })).toBe("setup")
    expect(firstLookOf({ done: false, existing: false })).toBe("setup")
  })
})

describe("retryDelay", () => {
  test("starts at two seconds, doubles, and stops growing at a minute", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(retryDelay)).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000])
  })
})

describe("createFirstLook", () => {
  test("asks once when the settings context is there from the start, and decides on the answer", async () => {
    const look = setup(ctx("ctx-1"))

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

    look.setClient(ctx("ctx-1"))
    expect(look.asks.map((ask) => ask.client)).toEqual(["ctx-1"])

    look.asks[0]?.answer({ done: false })
    await tick()

    expect(look.decided).toEqual([{ look: "setup", client: "ctx-1" }])
    look.dispose()
  })

  test("once an answer decided, a rebuilt context asks nothing", async () => {
    const look = setup(ctx("ctx-1"))

    look.asks[0]?.answer({ done: false, existing: true })
    await tick()

    // The context is rebuilt, as it is when the server reconnects: a new object, even under the same name.
    look.setClient(ctx("ctx-1"))
    look.setClient(ctx("ctx-2"))
    await tick()

    expect(look.asks.map((ask) => ask.client)).toEqual(["ctx-1"])
    expect(look.decided).toEqual([{ look: "card", client: "ctx-1" }])
    look.dispose()
  })

  test("a context that takes over while the first one is still asking wins; the earlier answer is dropped", async () => {
    const look = setup(ctx("ctx-1"))

    look.setClient(ctx("ctx-2"))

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

  test("a server that stays silent decides nothing and is not asked twice at once", async () => {
    const look = setup(ctx("ctx-1"))

    await tick()

    expect(look.asks.map((ask) => ask.client)).toEqual(["ctx-1"])
    expect(look.asks[0]?.signal.aborted).toBe(false)
    expect(look.decided).toEqual([])
    look.dispose()
  })

  test("an ask that ends without an answer is asked again on the same context, until one comes", async () => {
    const look = setup(ctx("ctx-1"))

    look.asks[0]?.fail()
    await tick()
    look.asks[1]?.fail()
    await tick()

    expect(look.asks.map((ask) => ask.client)).toEqual(["ctx-1", "ctx-1", "ctx-1"])
    expect(look.decided).toEqual([])

    look.asks[2]?.answer({ done: false })
    await tick()

    expect(look.decided).toEqual([{ look: "setup", client: "ctx-1" }])
    look.dispose()
  })

  test("after a refused ask, the next context still gets its look", async () => {
    const look = setup(ctx("ctx-1"))

    look.asks[0]?.fail()
    look.setClient(ctx("ctx-2"))
    await tick()

    expect(look.asks.map((ask) => ask.client)).toEqual(["ctx-1", "ctx-2"])

    look.asks[1]?.answer({ done: true, at: 5 })
    await tick()

    expect(look.decided).toEqual([{ look: "none", client: "ctx-2" }])
    look.dispose()
  })

  test("the ask stops with its owner, and an answer after that decides nothing", async () => {
    const look = setup(ctx("ctx-1"))

    look.dispose()

    expect(look.asks[0]?.signal.aborted).toBe(true)

    look.asks[0]?.answer({ done: false })
    await tick()

    expect(look.decided).toEqual([])
  })

  test("a refused ask after the owner went away is not asked again", async () => {
    const look = setup(ctx("ctx-1"))

    look.dispose()
    look.asks[0]?.fail()
    await tick()

    expect(look.asks).toHaveLength(1)
  })
})
