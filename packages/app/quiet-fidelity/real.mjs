// Checks the REAL route tree in the running desktop app (Electron over CDP), not a fixture:
//   1. with the Quiet theme the shell is molly's: no upstream sidebar or tabs, the key boxes exist, the sizes that do
//      not depend on content (composer card, send button, mascot, sidebar width) match the artboard;
//   2. with another theme the upstream shell is untouched (the negative check).
//
//   CDP=http://127.0.0.1:19333 node real.mjs      (start the app as quiet-fidelity/README.md says)
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"

const here = dirname(fileURLToPath(import.meta.url))
const browser = await chromium.connectOverCDP(process.env.CDP ?? "http://127.0.0.1:19333")
const page = browser.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

const reload = async (theme, scheme) => {
  await page.evaluate(
    ([theme, scheme]) => {
      localStorage.setItem("opencode-theme-id", theme)
      localStorage.setItem("opencode-color-scheme", scheme)
    },
    [theme, scheme],
  )
  await page.goto("http://localhost:5173/index.html")
  await page.waitForTimeout(6000)
}

const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}

// 1. Quiet, on the start screen (a draft), both schemes.
for (const scheme of ["dark", "light"]) {
  await reload("quiet", scheme)
  await page.getByRole("button", { name: "New session" }).first().click()
  await page.waitForTimeout(2500)

  const state = await page.evaluate(() => {
    const box = (key) => {
      const el = document.querySelector(`[data-quiet="${key}"]`)
      if (!el) return undefined
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }
    return {
      quiet: !!document.querySelector('[data-quiet="root"]'),
      screen: document.querySelector('[data-quiet="root"]')?.dataset.screen,
      upstreamSidebar: !!document.querySelector('[data-slot="vertical-tabs-sidebar"]'),
      boxes: Object.fromEntries(["topbar", "sidebar", "newSession", "mascot", "heading", "composer", "textarea", "send"].map((key) => [key, box(key)])),
    }
  })

  const reference = JSON.parse(readFileSync(join(here, "reference", `home.${scheme}.json`), "utf8")).boxes
  console.log(`-- real app, Quiet ${scheme}`)
  expect(state.quiet && state.screen === "home", `${scheme}: the Quiet shell is on the start screen`)
  expect(!state.upstreamSidebar, `${scheme}: no upstream sidebar`)
  for (const [key, size] of Object.entries({ topbar: ["h"], sidebar: ["w"], newSession: ["w", "h"], mascot: ["w", "h"], composer: ["w", "h"], textarea: ["w", "h"], send: ["w", "h"] })) {
    const real = state.boxes[key]
    expect(!!real, `${scheme}: ${key} exists`)
    if (!real) continue
    const delta = Math.max(...size.map((axis) => Math.abs(real[axis] - reference[key][axis])))
    // The sidebar is narrower than the artboard's content-sized one only by what its text needs (see the PR).
    expect(delta <= 4, `${scheme}: ${key} size within 4px of the artboard (${size.map((axis) => `${axis} ${real[axis].toFixed(1)} vs ${reference[key][axis].toFixed(1)}`).join(", ")})`)
  }
}

// 2. Another theme keeps upstream's shell.
await reload("oc-2", "dark")
const upstream = await page.evaluate(() => ({
  quiet: !!document.querySelector('[data-quiet="root"]'),
  tabs: !!document.querySelector('[data-slot="titlebar-tabs"]'),
  wordmark: !!document.querySelector('[data-component="new-session-wordmark"]'),
}))
console.log("-- real app, another theme (oc-2)")
expect(!upstream.quiet, "oc-2: no Quiet shell")
expect(upstream.tabs && upstream.wordmark, "oc-2: upstream's tab strip and wordmark are there")

await reload("quiet", "light")
await browser.close()
process.exitCode = failures.length ? 1 : 0
console.log(failures.length ? `${failures.length} checks failed` : "all real-app checks passed")
