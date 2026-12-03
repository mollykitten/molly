import { afterEach, expect, test } from "bun:test"
import { defaults } from "./defaults"
import { watchAway } from "./idle"

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// Test-only state, reset in afterEach: the module-state rule is for plugin code that outlives a window.
// ast-grep-ignore: gui-plugin-no-module-state
let focused = true

// ast-grep-ignore: gui-plugin-no-module-state
let disposers: Array<() => void> = []

const start = (delay = 20) => {
  const calls: string[] = []

  disposers.push(watchAway({ delay, pause: () => calls.push("pause"), resume: () => calls.push("resume") }))

  return calls
}

const setFocus = (next: boolean) => {
  focused = next

  window.dispatchEvent(new Event(next ? "focus" : "blur"))
}

document.hasFocus = () => focused

afterEach(() => {
  for (const dispose of disposers) dispose()
  disposers = []
  focused = true
})

test("the live background is on by default", () => {
  expect(defaults.enabled).toBe(true)
})

test("a focused window never pauses", async () => {
  const calls = start()
  await wait(60)
  expect(calls).toEqual([])
})

test("a window that stays unfocused pauses once, then resumes on focus", async () => {
  const calls = start()
  setFocus(false)
  await wait(60)
  expect(calls).toEqual(["pause"])

  setFocus(true)
  expect(calls).toEqual(["pause", "resume"])
})

test("a short blur does not pause", async () => {
  const calls = start(40)
  setFocus(false)
  await wait(10)
  setFocus(true)
  await wait(80)
  expect(calls).toEqual([])
})

test("a hidden window pauses and resumes when it shows again", async () => {
  const calls = start()
  let hidden = true
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden })
  document.dispatchEvent(new Event("visibilitychange"))
  await wait(60)
  expect(calls).toEqual(["pause"])

  hidden = false
  document.dispatchEvent(new Event("visibilitychange"))
  expect(calls).toEqual(["pause", "resume"])
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false })
})

test("disposing stops the pending pause", async () => {
  const calls: string[] = []
  const dispose = watchAway({ delay: 20, pause: () => calls.push("pause"), resume: () => calls.push("resume") })
  setFocus(false)
  dispose()
  await wait(60)
  expect(calls).toEqual([])
})
