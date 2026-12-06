// The kit's filtered Select, driven by the keyboard only: the focus stays in the filter, typed text stays typed, the arrows move
// the highlight that the filter names with aria-activedescendant, Enter picks, Escape closes. Lab story, so no server is needed.
//
//   LAB_URL=http://127.0.0.1:6417 node quiet-fidelity/select-keys.mjs
import { chromium } from "@playwright/test"
import { prepare } from "./prepare.mjs"

const base = process.env.LAB_URL ?? "http://127.0.0.1:6417"
const browser = await chromium.launch({ channel: "chrome" })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const failures = []
const check = (ok, what) => (ok ? console.log(`ok   ${what}`) : (console.log(`FAIL ${what}`), failures.push(what)))

await prepare(page, "light")
await page.goto(`${base}/iframe.html?id=quiet-kit--components&viewMode=story&globals=theme:light`)
const trigger = page.getByRole("button", { name: "Model", exact: true })
await trigger.waitFor()
await trigger.focus()
await page.keyboard.press("Enter")

const field = page.getByRole("combobox", { name: "Filter models" })
await field.waitFor({ timeout: 5000 })
check(await field.evaluate((el) => el === document.activeElement), "opening puts the focus in the filter")
check((await page.getByRole("listbox").count()) === 1, "the list is a listbox")
check((await page.getByRole("option").count()) === 15, "every model and the clear entry are options")

await page.keyboard.type("model-1")
check((await field.inputValue()) === "model-1", "typed text stays in the filter")
const shown = await page.getByRole("option").count()
check(shown >= 2 && shown < 14, `the list is filtered (${shown})`)

await page.keyboard.press("ArrowDown")
const active = await field.getAttribute("aria-activedescendant")
check(Boolean(active) && (await page.locator(`#${active}`).getAttribute("role")) === "option", "aria-activedescendant names an option")
check(await field.evaluate((el) => el === document.activeElement), "arrows leave the focus in the filter")
check((await field.inputValue()) === "model-1", "arrows do not drop the typed text")

const label = (await page.locator(`#${active}`).textContent())?.trim()
await page.keyboard.press("Enter")
await page.getByRole("combobox").waitFor({ state: "detached" })
check((await trigger.textContent())?.includes(label ?? "?"), `Enter picks the highlighted model (${label})`)

await page.keyboard.press("Enter")
await page.getByRole("combobox", { name: "Filter models" }).waitFor()
await page.getByRole("option", { name: "Use the default" }).click()
check((await trigger.textContent())?.includes("Default"), "the clear entry removes the setting")

await page.keyboard.press("Enter")
await page.getByRole("combobox", { name: "Filter models" }).waitFor()
await page.keyboard.press("Escape")
check((await page.getByRole("combobox").count()) === 0 && (await trigger.evaluate((el) => el === document.activeElement)), "Escape closes it and returns to the button")

await browser.close()
if (failures.length) process.exit(1)
