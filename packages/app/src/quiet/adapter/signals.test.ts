import { describe, expect, test } from "bun:test"
import type { SessionMetadata } from "@opencode/schema/session-metadata"
import { judgeNeedsUser, readReview } from "./signals"

const user = (metadata?: SessionMetadata) => ({ type: "user", metadata })

const assistant = () => ({ type: "assistant" })

describe("judgeNeedsUser", () => {
  test("a parked verdict that nobody answered needs the user", () => {
    expect(judgeNeedsUser([user(), assistant(), user({ source: "judge", parked: true })])).toBe(true)
  })

  test("the person's next message ends it", () => {
    expect(judgeNeedsUser([user({ source: "judge", parked: true }), assistant(), user()])).toBe(false)
  })

  test("a steering message that is not parked sends the work back, it does not wait", () => {
    expect(judgeNeedsUser([user(), user({ source: "judge", round: 1 })])).toBe(false)
  })

  test("the judge's last word counts even with the worker's reply after it", () => {
    expect(judgeNeedsUser([user({ source: "judge", parked: true }), assistant()])).toBe(true)
  })

  test("no messages loaded, or none from the judge, is not parked", () => {
    expect(judgeNeedsUser([])).toBe(false)
    expect(judgeNeedsUser([user(), assistant()])).toBe(false)
  })
})

describe("readReview", () => {
  test("reads the merge request", () => {
    expect(readReview({ review: { label: " MR !212 ", comments: 2, added: 340, removed: 88 } })).toEqual({
      label: "MR !212",
      comments: 2,
      added: 340,
      removed: 88,
    })
  })

  test("keeps only what is a count", () => {
    expect(readReview({ review: { label: "PR 7", comments: -1, added: "many" } })).toEqual({
      label: "PR 7",
      comments: undefined,
      added: undefined,
      removed: undefined,
    })
  })

  const none: (SessionMetadata | undefined)[] = [
    undefined,
    {},
    { review: "MR !1" },
    { review: { label: "" } },
    { review: { comments: 1 } },
    { review: [] },
  ]

  test.each(none)("%j is no review", (metadata) => {
    expect(readReview(metadata)).toBeUndefined()
  })
})
