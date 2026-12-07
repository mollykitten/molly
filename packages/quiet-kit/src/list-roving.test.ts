import { afterEach, describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createListRoving } from "./surfaces"

// A page as the Inbox draws it: two lists of rows (with `data-qk-roving`), a button inside the first row.
function page(counts: number[]) {
  const root = document.createElement("div")

  counts.forEach((count, list) => {
    const ul = document.createElement("ul")

    for (let index = 0; index < count; index++) {
      const row = document.createElement("li")

      row.setAttribute("data-qk-roving", "")
      row.tabIndex = -1
      row.textContent = `row ${list}.${index}`
      ul.append(row)
    }

    root.append(ul)
  })

  root.querySelector("[data-qk-roving]")?.append(Object.assign(document.createElement("button"), { textContent: "Dismiss" }))
  document.body.append(root)

  return root
}

const rows = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>("[data-qk-roving]"))
const stops = (root: HTMLElement) => rows(root).map((row) => row.tabIndex)
const press = (target: HTMLElement, key: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }))
const settled = () => new Promise((resolve) => setTimeout(resolve, 50))

let dispose = () => {}

function mount(root: HTMLElement, fallback?: () => HTMLElement | undefined) {
  createRoot((done) => {
    dispose = done
    createListRoving(() => root, { fallback })
  })
}

afterEach(() => {
  dispose()
  document.body.innerHTML = ""
})

describe("createListRoving", () => {
  test("Tab stops on one row, the first", () => {
    const root = page([2, 2])

    mount(root)
    expect(stops(root)).toEqual([0, -1, -1, -1])
  })

  test("the arrows, J and K move across the lists, and the stop follows", () => {
    const root = page([2, 2])

    mount(root)
    const [first, second, third, fourth] = rows(root)

    first!.focus()
    press(first!, "ArrowDown")
    expect(document.activeElement).toBe(second)
    press(second!, "j")
    expect(document.activeElement).toBe(third)
    expect(stops(root)).toEqual([-1, -1, 0, -1])
    press(third!, "k")
    expect(document.activeElement).toBe(second)
    press(second!, "End")
    expect(document.activeElement).toBe(fourth)
    press(fourth!, "Home")
    expect(document.activeElement).toBe(first)
  })

  test("a key on a button inside a row is the button's", () => {
    const root = page([2])

    mount(root)
    const button = root.querySelector("button")!

    button.focus()
    expect(press(button, "j")).toBe(true)
    expect(document.activeElement).toBe(button)
  })

  test("a row that leaves hands the focus to the row that took its place", async () => {
    const root = page([3])

    mount(root)
    const [, second, third] = rows(root)

    second!.focus()
    second!.remove()
    await settled()
    expect(document.activeElement).toBe(third)
    expect(stops(root)).toEqual([-1, 0])
  })

  test("the last row that leaves hands it to the one before", async () => {
    const root = page([2])

    mount(root)
    const [first, second] = rows(root)

    second!.focus()
    second!.remove()
    await settled()
    expect(document.activeElement).toBe(first)
  })

  test("a row that leaves after the person clicked elsewhere leaves the focus alone", async () => {
    const root = page([3])

    mount(root)
    const [first] = rows(root)
    const button = root.querySelector("button")!

    // Dismiss had the focus, then a click on empty space took it to the page.
    button.focus()
    button.blur()
    await settled()
    first!.remove()
    await settled()
    expect(document.activeElement).toBe(document.body)
  })

  test("the last row that leaves with the focus hands it to the fallback", async () => {
    const root = page([1])
    const heading = document.createElement("h1")

    root.prepend(heading)
    mount(root, () => heading)
    const [only] = rows(root)

    only!.focus()
    only!.remove()
    await settled()
    expect(document.activeElement).toBe(heading)
    expect(heading.tabIndex).toBe(-1)
  })

  test("a button in a row that is no stop hands the focus to the next row when its row leaves", async () => {
    const root = page([2])
    const plain = document.createElement("li")
    const button = Object.assign(document.createElement("button"), { textContent: "Dismiss" })

    // A result with nothing to open: no `data-qk-roving`, only its Dismiss.
    plain.append(button)
    root.querySelector("ul")!.insertBefore(plain, rows(root)[1]!)
    mount(root)
    const [, second] = rows(root)

    button.focus()
    await settled()
    plain.remove()
    await settled()
    expect(document.activeElement).toBe(second)
  })
})
