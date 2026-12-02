import { chromium } from "@playwright/test"
const b = await chromium.connectOverCDP("http://127.0.0.1:19466")
const page = b.contexts()[0].pages()[0]
console.log(await page.evaluate(() => { const f = document.querySelector('iframe[title="Design canvas"]'); return { src: f?.getAttribute("src"), w: f?.getBoundingClientRect().width } }))
const msgs = []
page.on("console", (m) => msgs.push(m.type() + " " + m.text().slice(0, 300)))
page.on("requestfailed", (r) => msgs.push("failed " + r.url().slice(0, 100) + " " + r.failure()?.errorText))
await page.getByText("Inspector", { exact: true }).first().click().catch(() => {})
await page.waitForTimeout(500)
await page.getByText("Design", { exact: true }).first().click().catch(() => {})
await page.waitForTimeout(2500)
console.log(msgs.slice(0, 10))
await b.close()
