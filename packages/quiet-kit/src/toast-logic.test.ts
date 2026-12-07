import { describe, expect, test } from "bun:test"
import {
  TOAST_DURATION,
  TOAST_VISIBLE,
  pauseCountdown,
  startCountdown,
  toastDuration,
  toastTakesEscape,
  stackLayout,
  toastTone,
} from "./toast-logic"

describe("toastDuration", () => {
  test("a toast with no time stays for the default", () => {
    expect(toastDuration({ persistent: false })).toBe(TOAST_DURATION)
  })

  test("a given time is kept", () => {
    expect(toastDuration({ duration: 1500, persistent: false })).toBe(1500)
  })

  test("a persistent toast, or an endless or empty time, has no timer", () => {
    expect(toastDuration({ persistent: true })).toBeUndefined()
    expect(toastDuration({ duration: 1500, persistent: true })).toBeUndefined()
    expect(toastDuration({ duration: Number.POSITIVE_INFINITY, persistent: false })).toBeUndefined()
    expect(toastDuration({ duration: 0, persistent: false })).toBeUndefined()
  })
})

describe("stackLayout", () => {
  const gap = 12
  const stack = (count: number, leaving: number[] = []) =>
    Array.from({ length: count }, (_, i) => ({ id: -(i + 1), height: 40, leaving: leaving.includes(-(i + 1)) }))

  test("the newest toast is the front one; each older one is one place back", () => {
    const { slots, front } = stackLayout(stack(3), gap)

    expect(slots.get(-3)).toEqual({ index: 0, offset: 0, shown: true })
    expect(slots.get(-2)).toEqual({ index: 1, offset: 52, shown: true })
    expect(slots.get(-1)).toEqual({ index: 2, offset: 104, shown: true })
    expect(front).toBe(40)
  })

  test("open, each stands above the toasts newer than it by their heights and the gaps", () => {
    const items = [
      { id: -1, height: 40, leaving: false },
      { id: -2, height: 90, leaving: false },
      { id: -3, height: 60, leaving: false },
    ]
    const { slots } = stackLayout(items, gap)

    expect(slots.get(-3)?.offset).toBe(0)
    expect(slots.get(-2)?.offset).toBe(72)
    expect(slots.get(-1)?.offset).toBe(72 + 102)
  })

  test("past the limit the older ones wait behind the last shown", () => {
    const { slots } = stackLayout(stack(TOAST_VISIBLE + 2), gap)
    const shown = [...slots.values()].filter((slot) => slot.shown)

    expect(shown).toHaveLength(TOAST_VISIBLE)
    expect(slots.get(-1)).toMatchObject({ shown: false, index: TOAST_VISIBLE })
    expect(slots.get(-(TOAST_VISIBLE + 2))).toMatchObject({ shown: true, index: 0 })
  })

  test("a leaving toast takes no place and the others close up", () => {
    const { slots } = stackLayout(stack(3, [-2]), gap)

    expect(slots.has(-2)).toBe(false)
    expect(slots.get(-1)).toMatchObject({ index: 1, offset: 52 })
  })

  test("a toast that was waiting comes back when a shown one leaves", () => {
    expect(stackLayout(stack(TOAST_VISIBLE + 1), gap).slots.get(-1)?.shown).toBe(false)
    expect(stackLayout(stack(TOAST_VISIBLE + 1, [-(TOAST_VISIBLE + 1)]), gap).slots.get(-1)?.shown).toBe(true)
  })

  test("an empty stack has no front", () => {
    expect(stackLayout([], gap).front).toBe(0)
  })
})

describe("countdown", () => {
  test("counts down only while it runs", () => {
    const running = startCountdown({ left: 5000 }, 1000)
    const paused = pauseCountdown(running, 3500)

    expect(paused).toEqual({ left: 2500 })
    expect(pauseCountdown(paused, 9000)).toEqual({ left: 2500 })
  })

  test("never goes below nothing", () => {
    expect(pauseCountdown(startCountdown({ left: 100 }, 0), 5000).left).toBe(0)
  })
})

describe("toastTakesEscape", () => {
  const press = (patch: Partial<{ key: string; defaultPrevented: boolean; isComposing: boolean }> = {}) => ({
    key: "Escape",
    defaultPrevented: false,
    isComposing: false,
    ...patch,
  })

  test("takes a plain Escape", () => {
    expect(toastTakesEscape(press(), { layers: 0, modal: false, closable: true })).toBe(true)
  })

  test("leaves it to an open popover, menu or dialog of the kit", () => {
    expect(toastTakesEscape(press(), { layers: 1, modal: false, closable: true })).toBe(false)
  })

  test("leaves it to a toast nobody can close: a custom one is its caller's", () => {
    expect(toastTakesEscape(press(), { layers: 0, modal: false, closable: false })).toBe(false)
  })

  test("leaves it to a modal dialog of the app", () => {
    expect(toastTakesEscape(press(), { layers: 0, modal: true, closable: true })).toBe(false)
  })

  test("does not take a key something handled, a composition, or another key", () => {
    expect(toastTakesEscape(press({ defaultPrevented: true }), { layers: 0, modal: false, closable: true })).toBe(false)
    expect(toastTakesEscape(press({ isComposing: true }), { layers: 0, modal: false, closable: true })).toBe(false)
    expect(toastTakesEscape(press({ key: "Enter" }), { layers: 0, modal: false, closable: true })).toBe(false)
  })
})

describe("toastTone", () => {
  test("an error announces itself (alert), the rest are a status", () => {
    expect(toastTone("error").role).toBe("alert")
    expect(toastTone("success").role).toBe("status")
    expect(toastTone("loading").role).toBe("status")
    expect(toastTone("default").role).toBe("status")
  })

  test("only loading is busy", () => {
    expect(toastTone("loading").busy).toBe(true)
    expect(["default", "success", "error"].some((variant) => toastTone(variant as "default").busy)).toBe(false)
  })

  test("success, error and loading have a mark, a plain toast none", () => {
    expect(toastTone("success").mark).toBe("success")
    expect(toastTone("error").mark).toBe("error")
    expect(toastTone("loading").mark).toBe("loading")
    expect(toastTone("default").mark).toBeUndefined()
  })
})
