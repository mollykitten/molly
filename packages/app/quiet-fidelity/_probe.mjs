import { chromium } from "@playwright/test"
import { readFileSync } from "node:fs"
const H = process.env.HOME + "/dev/molly-dist/smoke/design-demo"
const reg = JSON.parse(readFileSync(H + "/state/molly/service.json", "utf8"))
const project = H + "/project"
const headers = { authorization: "Basic " + btoa("opencode:" + reg.password), "content-type": "application/json", "x-opencode-directory": project }
const api = async (m, r, b) => { const x = await fetch(reg.url + r, { method: m, headers, body: b ? JSON.stringify(b) : undefined }); const t = await x.text(); if (!x.ok) throw new Error(m + r + " " + x.status + " " + t.slice(0, 300)); return t ? JSON.parse(t) : undefined }
console.log((await api("GET", "/api/info")).data?.version ?? "info")
const s = (await api("POST", "/api/session", { model: { id: "scripted", providerID: "mock" }, location: { directory: project } })).data
console.log("session", s.id)
const b = await chromium.connectOverCDP("http://127.0.0.1:19466")
const page = b.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
await page.evaluate(() => { localStorage.setItem("opencode-theme-id", "quiet"); localStorage.setItem("opencode-color-scheme", "dark") })
await page.reload(); await page.waitForTimeout(5000)
console.log(page.url())
console.log(await page.evaluate(() => document.body.innerText.slice(0, 600)))
await page.screenshot({ path: "/tmp/claude-501/probe-home.png" })
await b.close()
