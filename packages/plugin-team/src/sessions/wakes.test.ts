import { describe, expect, test } from "bun:test"
import { SubsessionWakes as Wakes } from "./wakes.js"

describe("wakes of the parent", () => {
  test("the parent is woken up to the limit and then waits", () => {
    let state: Wakes.State = { count: 0 }
    const woke: boolean[] = []
    for (let index = 0; index < 4; index++) {
      const step = Wakes.step(state, "m1", 3)
      woke.push(step.wake)
      state = step.next
    }
    expect(woke).toEqual([true, true, true, false])
    expect(state.count).toBe(3)
  })

  test("the user's own message starts the count over", () => {
    const held = Wakes.step({ count: 3, user: "m1" }, "m1", 3)
    expect(held.wake).toBe(false)
    const again = Wakes.step(held.next, "m2", 3)
    expect(again.wake).toBe(true)
    expect(again.next).toEqual({ count: 1, user: "m2" })
  })

  test("a stored value that is not a count is a fresh one", () => {
    expect(Wakes.decode(undefined)).toEqual({ count: 0 })
    expect(Wakes.decode({ count: -4, user: 7 })).toEqual({ count: 0 })
    expect(Wakes.decode({ count: 2, user: "m1" })).toEqual({ count: 2, user: "m1" })
  })
})
