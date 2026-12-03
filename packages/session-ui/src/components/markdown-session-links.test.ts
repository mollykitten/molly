import { GlobalRegistrator } from "@happy-dom/global-registrator"
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import {
  isSessionHref,
  markSessionLinks,
  parseSessionHref,
  sessionReferenceClipboardText,
  setupSessionLinks,
} from "./markdown-session-links"

const first = "ses_0123456789abcdefghijklmnop"

const second = "ses_abcdefghijklmnopqrstuvwxyz"

const title = (id: string) => ({ [first]: "Auth middleware", [second]: "Release notes" })[id]

beforeAll(() => GlobalRegistrator.register())

afterAll(() => GlobalRegistrator.unregister())

test("links complete IDs in prose and inline code without changing fenced code or existing links", () => {
  const root = document.createElement("div")
  root.innerHTML = `<p>Open ${first}, then <code>${second}</code>. See <a href="/docs">${first}</a>.</p><pre><code>${first}</code></pre>`
  markSessionLinks(root, title)

  const links = root.querySelectorAll<HTMLButtonElement>("button[data-session-id]")
  expect([...links].map((button) => button.dataset.sessionId)).toEqual([first, second])
  expect(links[0]?.textContent).toBe("@Auth middleware")
  expect(links[1]?.textContent).toBe("@Release notes")
  expect(root.querySelector("pre button")).toBeNull()
  expect(root.querySelector("a button")).toBeNull()
  expect(root.textContent).toBe(`Open @Auth middleware, then @Release notes. See ${first}.${first}`)
})

test("ignores incomplete IDs, identifiers, code snippets and IDs in URLs", () => {
  const root = document.createElement("div")
  root.innerHTML = `<p>ses_123 and x${first} and ${first}more and <code>${first}extra</code> and <a href="https://example.com/${first}">${first}</a></p>`
  markSessionLinks(root, title)
  expect(root.querySelector("button")).toBeNull()
})

test("does not link an unparsed fenced block while the markdown worker is pending", () => {
  const root = document.createElement("div")
  root.innerHTML = `\`\`\`text<br>${first}<br>\`\`\``
  markSessionLinks(root, title)
  expect(root.querySelector("button")).toBeNull()
})

test("delegates keyboard-activated clicks to the latest rendered ID", () => {
  const root = document.createElement("div")
  const opened: string[] = []
  const dispose = setupSessionLinks(root, () => (id) => opened.push(id))
  root.innerHTML = `<p>${first}</p>`
  markSessionLinks(root, title)
  root.querySelector("button")?.click()
  root.innerHTML = `<p><code>${second}</code></p>`
  markSessionLinks(root, title)
  root.querySelector("button")?.click()
  expect(opened).toEqual([first, second])
  expect(root.querySelector("button")?.getAttribute("type")).toBe("button")
  dispose()
  root.querySelector("button")?.click()
  expect(opened).toEqual([first, second])
})

test("unknown IDs stay mono; tokens and bare IDs follow current titles and deletion", () => {
  const root = document.createElement("div")
  root.innerHTML = `<p>@session:${first} and ${second} and ses_short</p>`
  markSessionLinks(root, (id) => (id === first ? "Original" : undefined))
  expect(root.querySelector("button")?.textContent).toBe("@Original")
  expect(root.querySelector("code")?.textContent).toBe(second)
  expect(root.querySelectorAll("button").length).toBe(1)
  markSessionLinks(root, () => "Renamed <session>")
  expect([...root.querySelectorAll("button")].map((link) => link.textContent)).toEqual([
    "@Renamed <session>",
    "@Renamed <session>",
  ])
  expect(root.querySelector("session")).toBeNull()
  markSessionLinks(root, () => undefined)
  expect(root.querySelector("button")).toBeNull()
  expect([...root.querySelectorAll("code")].map((code) => code.textContent)).toEqual([`@session:${first}`, second])
})

test("right-clicking a linked or plain reference opens its menu at the pointer", () => {
  const root = document.createElement("div")
  const menus: { sessionID: string; x: number; y: number }[] = []

  const dispose = setupSessionLinks(
    root,
    () => undefined,
    () => (input) => menus.push(input),
  )

  root.innerHTML = `<p>${first} and ${second}</p>`
  markSessionLinks(root, (id) => (id === first ? "Auth middleware" : undefined))
  const link = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 12, clientY: 34 })
  root.querySelector("button")?.dispatchEvent(link)
  const plain = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 6 })
  root.querySelector("code")?.dispatchEvent(plain)
  const prose = new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
  root.querySelector("p")?.dispatchEvent(prose)
  expect(menus).toEqual([
    { sessionID: first, x: 12, y: 34 },
    { sessionID: second, x: 5, y: 6 },
  ])
  expect([link.defaultPrevented, plain.defaultPrevented, prose.defaultPrevented]).toEqual([true, true, false])
  dispose()
})

test("a reference keeps the native menu when the host has none", () => {
  const root = document.createElement("div")
  const dispose = setupSessionLinks(root, () => undefined)
  root.innerHTML = `<p>${first}</p>`
  markSessionLinks(root, title)
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
  root.querySelector("button")?.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(false)
  dispose()
})

test("copied text writes each selected reference as its source instead of its title", () => {
  const root = document.createElement("div")
  document.body.append(root)
  root.innerHTML = `<p>Open @session:${first}, then <code>${second}</code>.</p><p>Plain</p>`
  markSessionLinks(root, title)
  const range = document.createRange()
  range.selectNodeContents(root.querySelector("p")!)
  expect(sessionReferenceClipboardText(root, [range])).toBe(`Open @session:${first}, then ${second}.`)
  expect(root.childElementCount).toBe(2)
  range.selectNodeContents(root.querySelector("button")!)
  expect(sessionReferenceClipboardText(root, [range])).toBe(`@session:${first}`)
  const plain = document.createRange()
  plain.selectNodeContents(root.querySelectorAll("p")[1]!)
  expect(sessionReferenceClipboardText(root, [plain])).toBeUndefined()
  root.remove()
})

describe("session: links", () => {
  const href = `session:${first}`

  test("reads a session from a well formed address, and nothing from another scheme or a malformed id", () => {
    expect(parseSessionHref(href)).toBe(first)
    expect(parseSessionHref(`  SESSION:${first}  `)).toBe(first)
    expect(parseSessionHref(`session:${first}extra`)).toBeUndefined()
    expect(parseSessionHref(`session:${first}/x`)).toBeUndefined()
    expect(parseSessionHref("session:ses_short")).toBeUndefined()
    expect(parseSessionHref(`session:SES_${first.slice(4)}`)).toBeUndefined()
    expect(parseSessionHref(`https://example.com/session:${first}`)).toBeUndefined()
    expect(parseSessionHref(first)).toBeUndefined()
    expect(parseSessionHref(undefined)).toBeUndefined()
  })

  test("the scheme is recognized even when the id is broken, so the link never goes anywhere else", () => {
    expect(isSessionHref("session:ses_short")).toBe(true)
    expect(isSessionHref(" Session:x")).toBe(true)
    expect(isSessionHref("https://example.com")).toBe(false)
    expect(isSessionHref("mysession:x")).toBe(false)
  })

  // What the sanitizer leaves of `[worker](session:ses_...)`: no href, the address in `data-app-link`.
  const rendered = (address: string, label = "worker") => {
    const root = document.createElement("div")
    root.innerHTML = `<p>Started <a data-app-link="${address}" role="link" tabindex="0">${label}</a> for it.</p>`

    return root
  }

  test("a link to a listed session is a button that opens it, with the author's words", () => {
    const root = rendered(href)
    const opened: string[] = []
    const dispose = setupSessionLinks(root, () => (id) => opened.push(id))
    markSessionLinks(root, title)

    const button = root.querySelector<HTMLButtonElement>("button[data-session-id]")
    expect(button?.textContent).toBe("worker")
    expect(button?.title).toBe("Auth middleware")
    expect(root.querySelector("a")).toBeNull()
    expect(root.textContent).toBe("Started worker for it.")
    button?.click()
    expect(opened).toEqual([first])
    dispose()
  })

  test("an unlisted session is plain text that turns into a button once it is listed, and back when it goes", () => {
    const root = rendered(`session:ses_uuuuuuuuuuuuuuuuuuuuuuuuuu`)
    const known = new Set<string>()
    const lookup = (id: string) => (known.has(id) ? "Later" : undefined)

    markSessionLinks(root, lookup)
    expect(root.querySelector("a, button")).toBeNull()
    expect(root.textContent).toBe("Started worker for it.")

    known.add("ses_uuuuuuuuuuuuuuuuuuuuuuuuuu")
    markSessionLinks(root, lookup)
    expect(root.querySelector("button")?.dataset.sessionId).toBe("ses_uuuuuuuuuuuuuuuuuuuuuuuuuu")

    known.clear()
    markSessionLinks(root, lookup)
    expect(root.querySelector("button")).toBeNull()
    expect(root.textContent).toBe("Started worker for it.")
  })

  test("a broken id is text, not a link, and no anchor with the scheme is left", () => {
    const root = rendered("session:ses_broken")
    markSessionLinks(root, title)
    expect(root.querySelector("a, button, [data-app-link]")).toBeNull()
    expect(root.textContent).toBe("Started worker for it.")
  })

  test("another app address keeps its link", () => {
    const root = rendered("vscode://file/x")
    markSessionLinks(root, title)
    expect(root.querySelector("a[data-app-link='vscode://file/x']")).not.toBeNull()
  })
})
