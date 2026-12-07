import { describe, expect, test } from "bun:test"
import { backgroundOf, firstFocusable, focusReturn, holdInert, releaseInert, TOPBAR_HEIGHT } from "./shell-logic"

function page() {
  const body = document.createElement("div")
  body.innerHTML = `<main id="main"><button id="page">p</button></main><div id="sheet"><a href="#" id="link">l</a></div><button class="qk-sheet-scrim" id="scrim"></button>`
  document.body.append(body)

  return { body, main: body.querySelector("#main")!, sheet: body.querySelector("#sheet")!, scrim: body.querySelector("#scrim")! }
}

describe("sheet inert holds", () => {
  test("two sheets holding the page keep it inert until both let go", () => {
    const { main } = page()

    holdInert(main)
    holdInert(main)
    expect(main.hasAttribute("inert")).toBe(true)

    releaseInert(main)
    expect(main.hasAttribute("inert")).toBe(true)

    releaseInert(main)
    expect(main.hasAttribute("inert")).toBe(false)
  })

  test("the background is the sheet's siblings, minus the sheet and the scrim", () => {
    const { sheet, main, scrim } = page()
    const held = backgroundOf(sheet)

    expect(held).toContain(main)
    expect(held).not.toContain(sheet)
    expect(held).not.toContain(scrim)
  })
})

describe("sheet focus", () => {
  test("an opened sheet focuses its first reachable control", () => {
    const { sheet } = page()

    expect(firstFocusable(sheet)?.id).toBe("link")
  })

  test("focus goes back to the opener only when it is still there and focus has not moved into the page", () => {
    const { sheet, main } = page()
    const opener = main.querySelector<HTMLElement>("#page")!
    const link = sheet.querySelector<HTMLElement>("#link")!

    expect(focusReturn(opener, sheet, link)).toBe(opener)
    expect(focusReturn(opener, sheet, document.body)).toBe(opener)
    // The person clicked somewhere else on the page: that focus is theirs.
    expect(focusReturn(opener, sheet, opener)).toBeUndefined()
    expect(focusReturn(null, sheet, link)).toBeUndefined()
    opener.remove()
    expect(focusReturn(opener, sheet, link)).toBeUndefined()
  })
})

describe("top bar heights", () => {
  test("48 for a bar, 40 for the compact one", () => {
    expect(TOPBAR_HEIGHT).toEqual({ regular: 48, compact: 40 })
  })
})
