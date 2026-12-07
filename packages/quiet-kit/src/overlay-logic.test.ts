import { describe, expect, test } from "bun:test"
import { closeIfDismissable, computePosition, embeddedEscape, firstChoice, moveIndex, opensOnKey, startArm } from "./overlay-logic"
import { escapeOn, insideLayerAbove, isTopLayer, openLayers, pushLayer, type Layer } from "./layers"

const viewport = { width: 1000, height: 800 }

const size = { width: 340, height: 300 }

const anchor = { left: 100, right: 180, top: 500, bottom: 532 }

describe("computePosition", () => {
  test("above the anchor: bottom is measured from the window's bottom edge", () => {
    const at = computePosition({ anchor, size, viewport, placement: "top", align: "start", gap: 8, margin: 12 })

    expect(at).toEqual({ left: 100, bottom: 800 - 500 + 8, placement: "top" })
  })

  test("below the anchor", () => {
    const at = computePosition({ anchor: { ...anchor, top: 100, bottom: 132 }, size, viewport, placement: "bottom", align: "start", gap: 8, margin: 12 })

    expect(at).toEqual({ left: 100, top: 140, placement: "bottom" })
  })

  test("the right edge of the panel meets the right edge of the anchor with align end", () => {
    expect(computePosition({ anchor, size, viewport, placement: "top", align: "end", gap: 8, margin: 12 }).left).toBe(12)
    expect(computePosition({ anchor: { ...anchor, left: 500, right: 600 }, size, viewport, placement: "top", align: "end", gap: 8, margin: 12 }).left).toBe(260)
  })

  test("clamped into the window on both sides with the margin to spare", () => {
    const left = computePosition({ anchor: { ...anchor, left: -50, right: 0 }, size, viewport, placement: "top", align: "start", gap: 8, margin: 12 })
    const right = computePosition({ anchor: { ...anchor, left: 900, right: 990 }, size, viewport, placement: "top", align: "start", gap: 8, margin: 12 })

    expect(left.left).toBe(12)
    expect(right.left).toBe(1000 - 340 - 12)
  })

  test("a panel wider than the window sits at the margin instead of going negative", () => {
    expect(computePosition({ anchor, size: { width: 2000, height: 100 }, viewport, placement: "top", align: "start", gap: 8, margin: 12 }).left).toBe(12)
  })

  test("flips to the side with more room when the requested one is too small", () => {
    const high = { ...anchor, top: 100, bottom: 132 }

    expect(computePosition({ anchor: high, size, viewport, placement: "top", align: "start", gap: 8, margin: 12 }).placement).toBe("bottom")
    expect(computePosition({ anchor: { ...anchor, top: 700, bottom: 732 }, size, viewport, placement: "bottom", align: "start", gap: 8, margin: 12 }).placement).toBe("top")
  })

  test("stays on the requested side when the other has no more room, and when flip is off", () => {
    const tall = { width: 340, height: 780 }

    expect(computePosition({ anchor: { ...anchor, top: 400, bottom: 432 }, size: tall, viewport, placement: "top", align: "start", gap: 8, margin: 12 }).placement).toBe("top")
    expect(computePosition({ anchor: { ...anchor, top: 100, bottom: 132 }, size, viewport, placement: "top", align: "start", gap: 8, margin: 12, flip: false }).placement).toBe("top")
  })
})

describe("moveIndex", () => {
  test("arrows move by one and stop at the ends", () => {
    expect(moveIndex("ArrowDown", 0, 3)).toBe(1)
    expect(moveIndex("ArrowDown", 2, 3)).toBe(2)
    expect(moveIndex("ArrowUp", 2, 3)).toBe(1)
    expect(moveIndex("ArrowUp", 0, 3)).toBe(0)
  })

  test("Home and End jump to the first and the last", () => {
    expect(moveIndex("Home", 2, 5)).toBe(0)
    expect(moveIndex("End", 1, 5)).toBe(4)
  })

  test("with nothing highlighted ArrowDown goes to the first and ArrowUp to the last", () => {
    expect(moveIndex("ArrowDown", -1, 4)).toBe(0)
    expect(moveIndex("ArrowUp", -1, 4)).toBe(3)
  })

  test("an empty list highlights nothing, and other keys are not navigation", () => {
    expect(moveIndex("ArrowDown", 0, 0)).toBe(-1)
    expect(moveIndex("End", 0, 0)).toBe(-1)
    expect(moveIndex("Enter", 0, 3)).toBeUndefined()
    expect(moveIndex("a", 0, 3)).toBeUndefined()
  })
})

describe("select helpers", () => {
  test("the first choice skips the entry that clears the setting", () => {
    expect(firstChoice([{ clear: true }, { clear: false }, { clear: false }])).toBe(1)
    expect(firstChoice([{ clear: false }])).toBe(0)
  })

  test("with no choice left (a filter that matches nothing) there is nothing to highlight", () => {
    expect(firstChoice([{ clear: true }])).toBe(-1)
    expect(firstChoice([])).toBe(-1)
  })

  test("a closed list opens on ArrowDown and ArrowUp, an open one does not re-open", () => {
    expect(opensOnKey("ArrowDown", false)).toBe(true)
    expect(opensOnKey("ArrowUp", false)).toBe(true)
    expect(opensOnKey("ArrowDown", true)).toBe(false)
    expect(opensOnKey("Home", false)).toBe(false)
  })
})

describe("startArm", () => {
  test("fires after the wait and not before", async () => {
    let armed = false

    startArm(25, () => (armed = true))
    expect(armed).toBe(false)
    await Bun.sleep(60)
    expect(armed).toBe(true)
  })

  test("cancelled, it never fires", async () => {
    let armed = false

    startArm(15, () => (armed = true))()
    await Bun.sleep(40)
    expect(armed).toBe(false)
  })
})

describe("layers", () => {
  const layer = (name: string, log: string[], nodes: Node[] = [], pass = false): Layer => ({
    contains: (node) => nodes.some((item) => item.contains(node)),
    escape: () => (log.push(name), pass ? ("pass" as const) : undefined),
  })

  const press = () => {
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })

    document.body.dispatchEvent(event)

    return event
  }

  test("Escape goes to the top layer only and is consumed", () => {
    const log: string[] = []
    const off = [pushLayer(layer("outer", log)), pushLayer(layer("inner", log))]
    const event = press()

    expect(log).toEqual(["inner"])
    expect(event.defaultPrevented).toBe(true)
    off[1]!()
    press()
    expect(log).toEqual(["inner", "outer"])
    off[0]!()
  })

  test("a layer that handled nothing lets Escape pass", () => {
    const log: string[] = []
    const off = pushLayer(layer("quiet", log, [], true))
    const event = press()

    expect(log).toEqual(["quiet"])
    expect(event.defaultPrevented).toBe(false)
    off()
  })

  test("the document listener lives only while a layer is open", () => {
    const log: string[] = []

    expect(openLayers()).toBe(0)
    pushLayer(layer("a", log))()
    expect(openLayers()).toBe(0)
    press()
    expect(log).toEqual([])
  })

  test("an Escape inside the top layer is left to what is inside it first, then to the layer's own element", () => {
    const log: string[] = []
    const box = document.createElement("div")
    const field = document.createElement("input")
    box.append(field)
    document.body.append(box)

    const own = layer("box", log, [box])
    const off = pushLayer(own)
    box.addEventListener("keydown", (event) => escapeOn(own, event))

    // an edit inside that cancels itself on Escape keeps the layer open
    const edit = (event: KeyboardEvent) => (event.preventDefault(), event.stopPropagation())
    field.addEventListener("keydown", edit)

    const press = () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))

    press()
    expect(log).toEqual([])
    field.removeEventListener("keydown", edit)

    // dispatchEvent returns false when the event was cancelled: somebody took the key
    const taken = !press()

    expect(log).toEqual(["box"])
    expect(taken).toBe(true)
    off()
    box.remove()
  })

  test("a layer's own element ignores Escape when another layer is above it", () => {
    const log: string[] = []
    const low = layer("low", log)
    const offs = [pushLayer(low), pushLayer(layer("high", log))]

    escapeOn(low, new KeyboardEvent("keydown", { key: "Escape", cancelable: true }))
    expect(log).toEqual([])
    offs.forEach((off) => off())
  })

  test("a press inside a layer above is not outside for the ones below", () => {
    const above = document.createElement("div")
    const inner = document.createElement("span")
    above.append(inner)

    const low = layer("low", [])
    const high = layer("high", [], [above])
    const offs = [pushLayer(low), pushLayer(high)]

    expect(insideLayerAbove(low, inner)).toBe(true)
    expect(insideLayerAbove(high, inner)).toBe(false)
    expect(isTopLayer(high)).toBe(true)
    expect(isTopLayer(low)).toBe(false)
    offs.forEach((off) => off())
  })
})

describe("an undismissable dialog", () => {
  test("Escape and the scrim close a dialog that can be dismissed", () => {
    let closed = 0

    closeIfDismissable(true, () => closed++)
    expect(closed).toBe(1)
  })

  test("and do not close one that cannot (a running action, `cancelDisabled`)", () => {
    let closed = 0

    closeIfDismissable(false, () => closed++)
    expect(closed).toBe(0)
  })

  test("in the dialog stack the key is taken so it reaches nothing behind, and only Escape", () => {
    const calls: string[] = []
    const event = (key: string) => ({ key, preventDefault: () => void calls.push("prevent"), stopPropagation: () => void calls.push("stop") })

    embeddedEscape(false, event("Escape"))
    expect(calls).toEqual(["prevent", "stop"])

    calls.length = 0
    embeddedEscape(false, event("Enter"))
    embeddedEscape(true, event("Escape"))
    expect(calls).toEqual([])
  })
})
