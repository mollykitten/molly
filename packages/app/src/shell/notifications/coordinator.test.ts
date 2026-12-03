import { afterEach, describe, expect, test } from "bun:test"
import { createNotificationCoordinator } from "./coordinator"

const original = typeof document === "undefined" ? undefined : document.hasFocus

const focus = (focused: boolean) => {
  if (typeof document !== "undefined") document.hasFocus = () => focused
}

afterEach(() => {
  if (typeof document !== "undefined" && original) document.hasFocus = original
})

// Each case uses its own event IDs: claims also live in localStorage, which the test run shares.
describe("system notifications", () => {
  test("a focused window stays silent and does not use the event up", async () => {
    focus(true)
    const coordinator = createNotificationCoordinator()
    const runs: string[] = []

    await coordinator.system("coord-focused", () => void runs.push("focused"))
    focus(false)
    await coordinator.system("coord-focused", () => void runs.push("later"))

    expect(runs).toEqual(["later"])
  })

  test("a focused window shows an alert about a session it does not show, once", async () => {
    focus(true)
    const coordinator = createNotificationCoordinator()
    const runs: string[] = []

    await coordinator.system("coord-elsewhere", () => void runs.push("a"), { ignoreFocus: true })
    await coordinator.system("coord-elsewhere", () => void runs.push("b"), { ignoreFocus: true })
    await coordinator.system("coord-elsewhere", () => void runs.push("c"))

    expect(runs).toEqual(["a"])
  })

  test("a background window shows it once", async () => {
    focus(false)
    const coordinator = createNotificationCoordinator()
    const runs: string[] = []

    await coordinator.system("coord-background", () => void runs.push("a"))
    await coordinator.system("coord-background", () => void runs.push("b"))

    expect(runs).toEqual(["a"])
  })
})
