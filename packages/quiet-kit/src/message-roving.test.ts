import { afterEach, describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createMessageRoving } from "./transcript"

// The column as the app draws it: messages (with `data-qk-message`) inside turns, and a button inside one of them.
function column(count: number) {
  const root = document.createElement("div")

  for (let index = 0; index < count; index++) {
    const turn = document.createElement("div")
    const message = document.createElement("div")

    message.setAttribute("data-qk-message", "")
    message.setAttribute("role", "article")
    message.tabIndex = -1
    message.textContent = `message ${index}`
    turn.append(message)
    root.append(turn)
  }

  root
    .querySelector("[data-qk-message]")!
    .append(Object.assign(document.createElement("button"), { textContent: "Copy" }))
  document.body.append(root)

  return root
}

const messages = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>("[data-qk-message]"))
const stops = (root: HTMLElement) => messages(root).map((message) => message.tabIndex)
const press = (target: HTMLElement, key: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }))

let dispose = () => {}

function mount(root: HTMLElement) {
  createRoot((done) => {
    dispose = done
    createMessageRoving(() => root)
  })
}

afterEach(() => {
  dispose()
  document.body.innerHTML = ""
})

describe("createMessageRoving", () => {
  test("Tab stops on one message, the latest", () => {
    const root = column(3)

    mount(root)
    expect(stops(root)).toEqual([-1, -1, 0])
  })

  test("the arrows and Home/End move the focus, and the stop follows it", () => {
    const root = column(3)

    mount(root)
    const [first, second, third] = messages(root)

    third!.focus()
    press(third!, "ArrowUp")
    expect(document.activeElement).toBe(second)
    expect(stops(root)).toEqual([-1, 0, -1])

    press(second!, "Home")
    expect(document.activeElement).toBe(first)
    press(first!, "End")
    expect(document.activeElement).toBe(third)
    press(third!, "ArrowDown")
    expect(document.activeElement).toBe(third)
    expect(stops(root)).toEqual([-1, -1, 0])
  })

  test("a key on a button inside a message is the button's", () => {
    const root = column(3)

    mount(root)
    const button = root.querySelector("button")!

    button.focus()
    expect(press(button, "ArrowDown")).toBe(true)
    expect(document.activeElement).toBe(button)
    // Focus inside a message makes that message the stop.
    expect(stops(root)).toEqual([0, -1, -1])
  })
})

describe("createMessageRoving, a message the pointer focused", () => {
  test("leaves the arrows to the page", () => {
    const root = column(3)

    mount(root)
    const [, second] = messages(root)

    second!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
    second!.focus()
    expect(press(second!, "ArrowDown")).toBe(true)
    expect(document.activeElement).toBe(second)
    // It still holds the stop, so Tab comes back to it.
    expect(stops(root)).toEqual([-1, 0, -1])
  })

  test("a press on the message the keyboard focused hands the arrows back to the page", () => {
    const root = column(3)

    mount(root)
    const [, second, third] = messages(root)

    third!.focus()
    press(third!, "ArrowUp")
    expect(document.activeElement).toBe(second)
    second!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
    expect(press(second!, "ArrowUp")).toBe(true)
    expect(document.activeElement).toBe(second)
  })
})
