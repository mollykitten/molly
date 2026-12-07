// The board and the automations inbox on real data: a running molly server (the packaged app's own, or `opencode serve`)
// serves the same renderer, so Chrome drives it with the server's basic-auth password.
//
//   SERVER=http://127.0.0.1:47491 PASSWORD=... OUT=/path/to/dir [APP=http://localhost:5199] node real-board.mjs [dark|light]
//
// Opens the session named by SESSION (default "Tickets from the shift"), switches to Kanban, then opens /automations, and
// saves a screenshot of each plus the board's column text to OUT.
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "@playwright/test"

const server = process.env.SERVER ?? "http://127.0.0.1:47491"
// The renderer can come from elsewhere (a vite dev server) while the data comes from the server.
const app = process.env.APP ?? server
const password = process.env.PASSWORD ?? ""
const out = process.env.OUT ?? "out/real"
const scheme = process.argv[2] ?? "dark"
const session = process.env.SESSION ?? "Tickets from the shift"

mkdirSync(out, { recursive: true })

const browser = await chromium.launch({ channel: "chrome" })
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  reducedMotion: "reduce",
})

await context.addInitScript(
  ([scheme]) => {
    localStorage.setItem("opencode-theme-id", "quiet")
    localStorage.setItem("opencode-color-scheme", scheme)
  },
  [scheme],
)

const page = await context.newPage()
const errors = []
page.on("pageerror", (error) => errors.push(error.message))

await page.goto(app)

// A browser has no paired server yet: connect with the server's password.
await page.getByText("Use password").click()
await page.locator('input[name="server"]').fill(server)
await page.locator('input[name="password"]').fill(password)
await page.getByRole("button", { name: "Connect" }).click()
await page.waitForSelector('[data-quiet="root"]', { timeout: 60_000 })
await page.waitForTimeout(3000)

await page.getByRole("link", { name: session }).first().click()
await page.waitForTimeout(2500)
await page.getByRole("button", { name: "Kanban" }).click()
await page.waitForSelector('[data-screen="board"]')
await page.waitForTimeout(2500)
await page.screenshot({ path: join(out, `board.${scheme}.png`) })

const columns = await page.evaluate(() =>
  [...document.querySelectorAll("[data-column]")].map((column) => ({
    column: column.getAttribute("data-column"),
    count: column.querySelector(".qk-column-count")?.textContent,
    cards: [...column.querySelectorAll("article")].map((card) => card.innerText.replaceAll("\n", " | ")),
  })),
)

writeFileSync(join(out, `board.${scheme}.json`), JSON.stringify(columns, null, 2))

await page.getByRole("button", { name: "Chat" }).click()
await page.waitForTimeout(800)
// The focus screen (inspector open) has the five-button rail; its Automations button opens the screen.
await page.getByRole("button", { name: "Open inspector" }).click()
await page.waitForSelector('[data-screen="focus"]')
await page.getByRole("button", { name: "Automations" }).click()
await page
  .waitForSelector('[data-screen="automations"]', { timeout: 30_000 })
  .catch(async (error) => {
    await page.screenshot({ path: join(out, `automations.${scheme}.failed.png`) })
    console.log(JSON.stringify({ url: page.url(), screen: await page.evaluate(() => document.querySelector('[data-quiet="root"]')?.dataset.screen), errors }))
    throw error
  })
await page.waitForTimeout(4000)
await page.screenshot({ path: join(out, `automations.${scheme}.png`) })

const inbox = await page.evaluate(() => document.querySelector('[data-quiet="inbox"]')?.innerText)

writeFileSync(join(out, `inbox.${scheme}.txt`), inbox ?? "no inbox")
console.log(JSON.stringify({ errors, columns: columns.map((column) => `${column.column}:${column.count}`) }))
await browser.close()
