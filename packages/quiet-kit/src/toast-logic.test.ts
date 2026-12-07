import { describe, expect, test } from "bun:test"
import {
  TOAST_DURATION,
  TOAST_VISIBLE,
  pauseCountdown,
  startCountdown,
  toastDuration,
  toastTakesEscape,
  toastTone,
  visibleToastIds,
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

describe("visibleToastIds", () => {
  const stack = (count: number, leaving: number[] = []) =>
    Array.from({ length: count }, (_, i) => ({ id: -(i + 1), leaving: leaving.includes(-(i + 1)) }))

  test("shows every toast up to the limit", () => {
    expect([...visibleToastIds(stack(TOAST_VISIBLE))]).toEqual(stack(TOAST_VISIBLE).map((item) => item.id))
  })

  test("past the limit the older ones wait", () => {
    const ids = visibleToastIds(stack(TOAST_VISIBLE + 2))

    expect(ids.size).toBe(TOAST_VISIBLE)
    expect(ids.has(-1)).toBe(false)
    expect(ids.has(-(TOAST_VISIBLE + 2))).toBe(true)
  })

  test("a leaving toast does not take a place", () => {
    const ids = visibleToastIds(stack(TOAST_VISIBLE + 1, [-(TOAST_VISIBLE + 1)]))

    expect(ids.has(-1)).toBe(true)
    expect(ids.has(-(TOAST_VISIBLE + 1))).toBe(false)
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
    expect(toastTakesEscape(press(), { layers: 0, modal: false })).toBe(true)
  })

  test("leaves it to an open popover, menu or dialog of the kit", () => {
    expect(toastTakesEscape(press(), { layers: 1, modal: false })).toBe(false)
  })

  test("leaves it to a modal dialog of the app", () => {
    expect(toastTakesEscape(press(), { layers: 0, modal: true })).toBe(false)
  })

  test("does not take a key something handled, a composition, or another key", () => {
    expect(toastTakesEscape(press({ defaultPrevented: true }), { layers: 0, modal: false })).toBe(false)
    expect(toastTakesEscape(press({ isComposing: true }), { layers: 0, modal: false })).toBe(false)
    expect(toastTakesEscape(press({ key: "Enter" }), { layers: 0, modal: false })).toBe(false)
  })
})

describe("toastTone", () => {
  test("only an error announces itself", () => {
    expect(toastTone("error").role).toBe("alert")
    expect(toastTone("success").role).toBe("group")
    expect(toastTone("loading").role).toBe("group")
    expect(toastTone("default").role).toBe("group")
  })

  test("success, error and loading have a mark, a plain toast none", () => {
    expect(toastTone("success").mark).toBe("success")
    expect(toastTone("error").mark).toBe("error")
    expect(toastTone("loading").mark).toBe("loading")
    expect(toastTone("default").mark).toBeUndefined()
  })
})
