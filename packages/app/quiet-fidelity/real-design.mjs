// Drives Design mode in the REAL app (a debug-channel build over CDP), with the scripted model of
// packages/plugin-design/script/demo-model.ts: chooses the Design agent, lets the panel open, comments on the canvas,
// sends the chip, and takes screenshots in both schemes. Measures the same key boxes as compare.mjs against the artboard.
//
//   CDP=http://127.0.0.1:19444 PROJECT=<dir from demo-model> OUT=<dir> node real-design.mjs
//
// The app must be started as the README says (isolated directories), with the debugging port.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"

const here = dirname(fileURLToPath(import.meta.url))
const out = process.env.OUT ?? join(here, "out", "real-design")
mkdirSync(out, { recursive: true })

const browser = await chromium.connectOverCDP(process.env.CDP ?? "http://127.0.0.1:19444")
const page = browser.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}

const theme = async (scheme) => {
  await page.evaluate((scheme) => {
    localStorage.setItem("opencode-theme-id", "quiet")
    localStorage.setItem("opencode-color-scheme", scheme)
  }, scheme)
  await page.reload()
  await page.waitForTimeout(5000)
}

const boxes = () =>
  page.evaluate(() => {
    const result = {}
    for (const el of document.querySelectorAll("[data-quiet]")) {
      const r = el.getBoundingClientRect()
      result[el.dataset.quiet] = { x: r.x, y: r.y, w: r.width, h: r.height }
    }
    return result
  })

export { page, expect, failures, out, theme, boxes, here, readFileSync, writeFileSync, join }
