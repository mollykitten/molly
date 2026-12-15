import { afterEach, describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createSessionFind, inFindScope } from "./find"

// The controller's handling of focus: the bar's field arrives (is mounted) more than once while the bar is open, and the
// composer's focus is not the bar's to take.

afterEach(() => {
  document.body.innerHTML = ""
})

describe("the find bar's field", () => {
  test("a field that is mounted again while the bar is open does not take the focus from where it is", async () => {
    await createRoot(async (dispose) => {
      const composer = document.createElement("div")
      const first = document.createElement("input")
      const second = document.createElement("input")

      composer.tabIndex = 0
      document.body.append(composer, first, second)

      const find = createSessionFind({ id: () => "ses", more: () => false, loadAll: async () => {} })

      find.show()
      find.field(first)
      await Promise.resolve()
      expect(document.activeElement).toBe(first)

      // The person went back to the composer; the bar remounts (its field is a new element).
      composer.focus()
      find.field(second)
      await Promise.resolve()
      expect(document.activeElement).toBe(composer)

      dispose()
    })
  })
})

describe("whose find key it is", () => {
  test("the session's everywhere but inside the side panel and the bottom pane", () => {
    document.body.innerHTML = `
      <nav><button id="sidebar"></button></nav>
      <div data-slot="session-side-region"><button id="side"></button></div>
      <div data-slot="session-bottom-pane"><button id="bottom"></button></div>`

    expect(inFindScope(document.body)).toBe(true)
    expect(inFindScope(document.querySelector("#sidebar"))).toBe(true)
    expect(inFindScope(document.querySelector("#side"))).toBe(false)
    expect(inFindScope(document.querySelector("#bottom"))).toBe(false)
  })

  test("nobody's while a modal dialog is open", () => {
    document.body.innerHTML = `<button id="page"></button><div role="dialog" aria-modal="true"><button id="dialog"></button></div>`

    expect(inFindScope(document.body)).toBe(false)
    expect(inFindScope(document.querySelector("#page"))).toBe(false)
    expect(inFindScope(document.querySelector("#dialog"))).toBe(false)
  })
})
