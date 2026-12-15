import { describe, expect, test } from "bun:test"
import { createReaderState, transitionReader, type ReaderEvent } from "./reader-machine"

const run = (...events: ReaderEvent[]) =>
  events.reduce((state, event) => transitionReader(state, event).state, createReaderState())

const left: ReaderEvent = { type: "link.left" }

const up: ReaderEvent = { type: "scrolled", atEnd: false, up: true }

describe("quiet reader", () => {
  test("follows the end until the reader scrolls away, and again once they are back", () => {
    expect(run().type).toBe("end")
    expect(run(up).type).toBe("reading")
    expect(run(up, { type: "scrolled", atEnd: true, up: false }).type).toBe("end")
  })

  test("what grows under the view before its scroll event is not the reader leaving the end", () => {
    expect(run({ type: "scrolled", atEnd: false, up: false }).type).toBe("end")
    // Once away, coming down short of the end is still away.
    expect(run(up, { type: "scrolled", atEnd: false, up: false }).type).toBe("reading")
  })

  test("a scroll while a link is on its way or held is not the reader's", () => {
    const atEnd: ReaderEvent = { type: "scrolled", atEnd: true, up: false }

    expect(run(left, atEnd).type).toBe("seeking")
    expect(run(left, { type: "link.landed", bottom: false }, atEnd).type).toBe("landed")
  })

  test("a message gone leaves a reader who was at the end there, however far what landed meanwhile put them", () => {
    expect(run(left, { type: "link.missed", atEnd: false }).type).toBe("end")
    expect(run(up, left, { type: "link.missed", atEnd: false }).type).toBe("reading")
    // A second link before the first is settled does not lose where they were.
    expect(run(left, left, { type: "link.missed", atEnd: false }).type).toBe("end")
  })

  test("a message held near the end is not the end unless nothing is below it", () => {
    const landed = (bottom: boolean): ReaderEvent => ({ type: "link.landed", bottom })

    expect(run(left, landed(false), { type: "hold.settled" }).type).toBe("reading")
    expect(run(left, landed(false), { type: "taken", up: false, atEnd: true }).type).toBe("reading")
    expect(run(left, landed(true), { type: "hold.settled" }).type).toBe("end")
    // A reply streaming below a held message ends its being at the bottom.
    expect(run(left, landed(true), { type: "hold.grown", bottom: false }, { type: "hold.settled" }).type).toBe("reading")
  })

  test("the reader's own scroll or jump calls a link off", () => {
    const seeking = run(left)

    expect(transitionReader(seeking, { type: "taken", up: true, atEnd: true })).toEqual({
      state: { type: "reading" },
      cancel: true,
    })
    expect(transitionReader(seeking, { type: "jumped", atEnd: false }).cancel).toBe(true)
    expect(transitionReader(run(up), { type: "taken", up: true, atEnd: false }).cancel).toBeUndefined()
  })

  test("another session opens at its end", () => {
    expect(run(up, { type: "session.changed" }).type).toBe("end")
    expect(run(left, { type: "session.changed" }).type).toBe("end")
  })
})
