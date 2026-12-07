// The kit's toasts, driven the way a person meets them: one appears without taking the focus, goes by itself, waits while the
// pointer or the focus is on it, runs its action once, closes from its button and from Escape (with the focus going back), and
// leaves Escape to an open dialog. Lab stories only (`quiet-kit-toast--*`), so no server is needed.
//
//   LAB_URL=http://127.0.0.1:6417 node quiet-fidelity/toast-behavior.mjs
import { chromium } from "@playwright/test"
import { prepare } from "./prepare.mjs"

const base = process.env.LAB_URL ?? "http://127.0.0.1:6417"
const browser = await chromium.launch({ channel: "chrome" })
const failures = []
const check = (ok, what) => (ok ? console.log(`ok   ${what}`) : (console.log(`FAIL ${what}`), failures.push(what)))

async function open(id, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: options.reducedMotion ?? "no-preference" })
  const page = await context.newPage()

  await prepare(page, { theme: "light" })
  await page.goto(`${base}/?id=quiet-kit-toast--${id}&globals=theme:light`)
  await page.waitForSelector(".qk-toasts", { state: "attached" })

  return page
}

const key = (page, name) => page.locator(`[data-quiet="${name}"]`)
const toasts = (page) => page.locator(".qk-toast")
const gone = (page, timeout = 3000) => page.waitForSelector(".qk-toast", { state: "detached", timeout }).then(() => true, () => false)

// ---- appearance, role, focus
{
  const page = await open("playground")
  const show = key(page, "toastTimed")

  await show.focus()
  await show.click()
  await toasts(page).first().waitFor()
  check((await toasts(page).count()) === 1, "a toast appears")
  check((await page.locator(".qk-toasts").getAttribute("aria-label")) === "Notifications", "the region has a name")
  check((await page.locator(".qk-toasts").getAttribute("aria-live")) === "polite", "the region is one polite live region")
  check((await toasts(page).first().getAttribute("role")) === null, "a toast has no live role of its own besides the notice's")
  check((await page.locator(".qk-toast [role]").count()) === 1, "one role inside a toast (the notice's)")
  check(await page.evaluate(() => document.activeElement?.getAttribute("data-quiet") === "toastTimed"), "the toast did not take the focus")
  check((await toasts(page).first().getAttribute("data-floating-overlay")) !== null, "the painted box is marked as a floating overlay")
  check((await page.locator(".qk-toasts").getAttribute("data-kb-top-layer")) !== null, "the stack is in the top layer (a modal dialog does not hide it)")
  check(await gone(page, 4500), "it goes by itself")
  await page.context().close()
}

// ---- hovering and focus hold the time
{
  const page = await open("playground")

  await key(page, "toastTimed").click()
  await toasts(page).first().waitFor()
  await page.waitForTimeout(300)
  await toasts(page).first().hover()
  await page.waitForTimeout(2200)
  check((await toasts(page).count()) === 1, "a toast waits while the pointer is on it")
  await page.mouse.move(10, 10)
  check(await gone(page, 3500), "and goes once the pointer leaves")
  await page.context().close()
}
{
  const page = await open("playground")

  await key(page, "toastTimed").click()
  await toasts(page).first().waitFor()
  await page.locator(".qk-toast .qk-toast-close").focus()
  await page.waitForTimeout(2200)
  check((await toasts(page).count()) === 1, "a toast waits while the focus is inside it")
  await page.evaluate(() => document.activeElement?.blur())
  check(await gone(page, 3500), "and goes once the focus leaves")
  await page.context().close()
}

// ---- the same toast shown again does not stack
{
  const page = await open("playground")

  await key(page, "toastPersistent").click()
  await toasts(page).first().waitFor()
  await key(page, "toastPersistent").click()
  await page.waitForTimeout(300)
  check((await toasts(page).count()) === 1, "the same toast shown twice is one toast")
  await page.context().close()
}

// ---- an action runs once and closes the toast; the close button closes it
{
  const page = await open("playground")

  await key(page, "toastAction").click()
  await toasts(page).first().waitFor()
  const restart = page.getByRole("button", { name: "Restart", exact: true })

  await restart.dblclick()
  check(await gone(page), "an action closes its toast")
  check((await key(page, "toastLog").textContent()) === "restart", "the action ran")
  await key(page, "toastAction").click()
  await toasts(page).first().waitFor()
  await page.getByRole("button", { name: "Later", exact: true }).click()
  check(await gone(page), "an action that only dismisses closes it")

  await key(page, "toastPersistent").click()
  await toasts(page).first().waitFor()
  await page.getByRole("button", { name: "Dismiss", exact: true }).click()
  check(await gone(page), "the close button closes it")
  await page.context().close()
}

// ---- Escape from inside a toast closes it and the focus goes back where it was
{
  const page = await open("playground")
  const show = key(page, "toastPersistent")

  await show.focus()
  await show.click()
  await toasts(page).first().waitFor()
  await toasts(page).first().focus()
  check(await page.evaluate(() => !!document.activeElement?.closest(".qk-toast")), "a toast can take the focus")
  await page.keyboard.press("Escape")
  check(await gone(page), "Escape from inside a toast closes it")
  check(await page.evaluate(() => document.activeElement?.getAttribute("data-quiet") === "toastPersistent"), "the focus went back to what had it before")

  await show.click()
  await toasts(page).first().waitFor()
  await page.keyboard.press("Escape")
  await page.waitForTimeout(300)
  check((await toasts(page).count()) === 1, "Escape with the focus elsewhere leaves the toast")
  await page.context().close()
}

// ---- Escape with a dialog open stays with the dialog
{
  const page = await open("playground")

  await key(page, "toastDialog").click()
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).first().waitFor()
  await toasts(page).first().waitFor()
  await page.keyboard.press("Escape")
  await page.waitForTimeout(400)
  check((await page.getByRole("button", { name: "Delete", exact: true }).count()) === 0, "Escape closed the dialog")
  check((await toasts(page).count()) === 1, "and the toast stayed")
  await page.context().close()
}

// ---- the tones, the stack
{
  const page = await open("tones")

  await toasts(page).first().waitFor()
  await page.waitForTimeout(400)
  check((await toasts(page).count()) === 4, "four tones, four toasts")
  check((await page.locator('.qk-toast[data-tone="error"] [role="alert"]').count()) === 1, "an error announces itself (role alert)")
  check((await page.locator('.qk-toast[data-tone="success"] [role="group"]').count()) === 1, "a success does not")
  const boxes = await toasts(page).evaluateAll((all) => all.map((el) => el.getBoundingClientRect()))

  check(boxes.every((box, i) => i === 0 || box.top >= boxes[i - 1].bottom), "the stack does not overlap")
  check(boxes.every((box) => Math.abs(box.right - boxes[0].right) < 1), "the toasts share one right edge")
  await page.context().close()
}
{
  const page = await open("stack")

  await toasts(page).first().waitFor()
  await page.waitForTimeout(400)
  check((await page.locator(".qk-toast-slot[data-shown]").count()) === 4, "a stack of four shows four")
  await page.context().close()
}

// ---- reduced motion: no movement, so a toast leaves at once
{
  const page = await open("playground", { reducedMotion: "reduce" })

  await key(page, "toastPersistent").click()
  await toasts(page).first().waitFor()
  await page.getByRole("button", { name: "Dismiss", exact: true }).click()
  check(await gone(page, 300), "with reduced motion a closed toast is gone at once")
  await page.context().close()
}

await browser.close()

if (failures.length) {
  console.log(`\n${failures.length} failed`)
  process.exit(1)
}
