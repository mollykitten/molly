import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { NOW, some } from "../fixture/usage"
import { createUsage } from "./data"
import type { UsageApi } from "./client"

// The forced refresh reaches the provider's endpoint, so one at a time: while one is out, another does nothing.

function harness() {
  let asked = 0
  const waiting: Array<() => void> = []

  const fake = {
    state: async () => some(),
    refresh: () => {
      asked++

      return new Promise((resolve) => waiting.push(() => resolve({ ...some(), now: NOW })))
    },
  }

  // SAFETY: the fake answers only the two calls the usage client makes; the rest of the generated client is never touched.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- a fake of a generated client
  const api: UsageApi = { rpc: () => fake as unknown as ReturnType<UsageApi["rpc"]> }

  return { api, asked: () => asked, release: () => waiting.shift()?.() }
}

describe("refresh", () => {
  test("is one at a time: a second ask while one is out is dropped, and the flag follows the request", async () => {
    const fake = harness()

    await createRoot(async (dispose) => {
      const usage = createUsage(() => ({ sdk: { api: fake.api } }), 1_000_000)

      expect(usage.refreshing()).toBe(false)
      const first = usage.refresh()
      const second = usage.refresh()

      expect(usage.refreshing()).toBe(true)
      expect(fake.asked()).toBe(1)

      fake.release()
      await Promise.all([first, second])

      expect(usage.refreshing()).toBe(false)
      void usage.refresh()
      expect(fake.asked()).toBe(2)
      fake.release()
      dispose()
    })
  })
})
