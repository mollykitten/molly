import { describe, expect, test } from "bun:test"
import { SubsessionRefusals as Refusals } from "./refusals.js"

const entry = (sessionID: string, messageID?: string, action = "shell") => ({ sessionID, action, resources: ["rm x"], messageID })

describe("which refusals are the user's own", () => {
  test("a plain rejection is a refusal; an approval is not", () => {
    const tracker = Refusals.make()
    tracker.asked("a", entry("s1", "m1"), 0)
    tracker.asked("b", entry("s1", "m2"), 0)
    expect(tracker.replied("a", "reject", false)?.entry.resources).toEqual(["rm x"])
    expect(tracker.replied("b", "once", false)?.kind).toBe("approved")
    expect(tracker.size()).toBe(0)
  })

  test("an approval is reported, so it can lift a refusal given earlier", () => {
    const tracker = Refusals.make()
    tracker.asked("a", entry("s1", "m1"), 0)
    expect(tracker.replied("a", "always", false)).toMatchObject({ kind: "approved", entry: { action: "shell" } })
  })

  test("the requests that fall with a refused one are not refusals", () => {
    const tracker = Refusals.make()
    tracker.asked("a", entry("s1", "m1"), 0)
    tracker.asked("b", entry("s1", "m1", "edit"), 0)
    tracker.asked("c", entry("s1", "m2"), 0)
    expect(tracker.replied("a", "reject", false)).toBeDefined()
    // The rest of the batch is rejected by core right after.
    expect(tracker.replied("b", "reject", false)).toBeUndefined()
    // Another message's request is its own question.
    expect(tracker.replied("c", "reject", false)).toBeDefined()
  })

  test("a close of the server, and a reply to a request never seen, are not answers", () => {
    const tracker = Refusals.make()
    tracker.asked("a", entry("s1", "m1"), 0)
    expect(tracker.replied("a", "reject", true)).toBeUndefined()
    expect(tracker.replied("never", "reject", false)).toBeUndefined()
  })

  test("the tracker lets go of old and surplus requests", () => {
    const tracker = Refusals.make({ ttl: 100, max: 3 })
    tracker.asked("old", entry("s1", "m1"), 0)
    tracker.asked("new", entry("s1", "m2"), 500)
    expect(tracker.size()).toBe(1)
    for (let index = 0; index < 10; index++) tracker.asked(`r${index}`, entry("s1", `m${index}`), 500)
    expect(tracker.size()).toBe(3)
    expect(tracker.replied("old", "reject", false)).toBeUndefined()
  })
})
