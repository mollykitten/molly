// The kit's toasts, driven the way a person meets them: one appears without taking the focus, goes by itself, waits while the
// pointer or the focus is on it, runs its action once, closes from its button and from Escape (with the focus going back), and
// leaves Escape to an open dialog or popover and to a custom toast that only its caller ends. They pile up in the corner (the
// newest in front, the two before it showing an edge) and open into a column under the pointer or the focus; a fourth toast
// pushes the oldest back without taking the focus down with it. Lab stories only (`quiet-kit-toast--*`), so no server is needed.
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

// ---- Escape with a popover open stays with the popover
{
  const page = await open("playground")

  await key(page, "toastPopover").click()
  await page.locator('[data-quiet="toastPopoverPanel"]').waitFor()
  await toasts(page).first().waitFor()
  await toasts(page).first().focus()
  await page.keyboard.press("Escape")
  await page.waitForTimeout(400)
  check((await page.locator('[data-quiet="toastPopoverPanel"]').count()) === 0, "Escape from inside a toast closed the popover")
  check((await toasts(page).count()) === 1, "and the toast stayed")
  await toasts(page).first().focus()
  await page.keyboard.press("Escape")
  check(await gone(page), "the next Escape closes the toast")
  await page.context().close()
}

// ---- a custom toast is its caller's: Escape does not close it
{
  const page = await open("playground")

  await key(page, "toastCustom").click()
  const custom = page.locator(".qk-toast[data-custom]")

  await custom.waitFor()
  check((await custom.getAttribute("tabindex")) === null, "a custom toast is not a tab stop of its own")
  check((await custom.locator(".qk-toast-close").count()) === 0, "and has no close button")
  await custom.dispatchEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
  await page.keyboard.press("Escape")
  await page.waitForTimeout(400)
  check((await custom.count()) === 1, "Escape leaves it standing")
  await page.context().close()
}

// ---- the fifth toast pushes the oldest back; the focus goes to a toast that stays, and the clocks keep running
{
  const page = await open("playground")

  await key(page, "toastTimed").click()
  await toasts(page).first().waitFor()
  await toasts(page).first().focus()
  await key(page, "toastMore").evaluate((el) => el.click())
  await page.waitForTimeout(500)
  check((await toasts(page).count()) === 5, "four more on top of one are five toasts")
  check((await page.locator(".qk-toast-slot[data-shown]").count()) === 3, "three of them are shown")
  check((await page.locator(".qk-toast-slot:not([data-shown])[inert]").count()) === 2, "and the two that wait are out of reach")
  check(await page.evaluate(() => !!document.activeElement?.closest(".qk-toast-slot[data-shown]")), "the focus went to a toast that stays, not into the hidden one")
  await page.evaluate(() => document.activeElement?.blur())
  check(await gone(page, 9000), "once the focus is gone every toast goes by itself: no clock is left stopped")
  await page.context().close()
}

// ---- the tones
{
  const page = await open("tones")

  await toasts(page).first().waitFor()
  await page.waitForTimeout(500)
  check((await toasts(page).count()) === 3, "success, error, loading: three toasts")
  check((await page.locator('.qk-toast[data-tone="error"] [role="alert"]').count()) === 1, "an error announces itself (role alert)")
  check((await page.locator('.qk-toast[data-tone="success"] [role="status"]').count()) === 1, "a success is a status")
  check((await page.locator('.qk-toast[data-tone="loading"] [role="status"]').count()) === 1, "so is a loading one")
  check((await page.locator('.qk-toast[data-tone="loading"]').getAttribute("aria-busy")) === "true", "and it says it is busy")
  check((await page.locator('.qk-toast[data-tone="success"][aria-busy], .qk-toast[data-tone="error"][aria-busy]').count()) === 0, "the others are not")
  await page.context().close()
}

// ---- the pile: folded in the corner, open under the pointer or the focus
{
  const page = await open("stack")
  const shown = page.locator(".qk-toast-slot[data-shown] .qk-toast")
  const boxes = () => shown.evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).sort((a, b) => a.top - b.top))

  await page.locator(".qk-toast-slot[data-front] .qk-toast").waitFor()
  await page.waitForTimeout(700)
  check((await page.locator(".qk-toast-slot[data-shown]").count()) === 3, "a pile of four shows three")
  check((await page.locator(".qk-toasts[data-open]").count()) === 0, "the pile starts folded")

  const front = page.locator(".qk-toast-slot[data-front] .qk-toast")
  const frontBox = await front.boundingBox()

  check(Math.abs(frontBox.x + frontBox.width - (1440 - 32)) < 1.5, `the front toast stands 32 from the right edge (${Math.round(1440 - frontBox.x - frontBox.width)})`)
  check(Math.abs(frontBox.y + frontBox.height - (900 - 48)) < 1.5, `and 48 from the bottom (${Math.round(900 - frontBox.y - frontBox.height)})`)
  check(Math.abs(frontBox.width - 320) < 1.5, `and is 320 wide (${Math.round(frontBox.width)})`)

  const folded = await boxes()

  check(folded.length === 3 && folded[0].top < folded[1].top && folded[1].top < folded[2].top, "folded, each one behind shows its edge above the one in front")
  check(folded[2].top - folded[1].top < 14 && folded[1].top - folded[0].top < 14, "an edge, not a column (less than a toast apart)")
  check(Math.abs(folded[2].height - folded[1].height / 0.95) < 4, "a toast behind is the front one's height, a little smaller")
  const bodies = await Promise.all([0, 1, 2, 3].map((i) => toasts(page).nth(i).evaluate((el) => ({ shown: !!el.closest("[data-shown]"), front: !!el.closest("[data-front]"), text: Number(getComputedStyle(el.querySelector(".qk-toast-body")).opacity) }))))

  check(bodies.filter((b) => b.shown && b.front).every((b) => b.text === 1), "the front toast shows its text")
  check(bodies.filter((b) => b.shown && !b.front).every((b) => b.text === 0), "the ones behind do not")

  // the pointer on any toast opens the pile
  await front.hover()
  await page.waitForTimeout(500)
  check((await page.locator(".qk-toasts[data-open]").count()) === 1, "the pointer opens the pile")
  const unfolded = await boxes()

  check(unfolded.every((box, i) => i === 0 || box.top >= unfolded[i - 1].bottom), "open, the toasts do not overlap")
  check(unfolded.every((box) => Math.abs(box.right - unfolded[0].right) < 1 && Math.abs(box.width - 320) < 1.5), "and share one right edge and one width")
  check(unfolded.every((box, i) => i === 0 || Math.abs(box.top - unfolded[i - 1].bottom - 12) < 1.5), "twelve apart")
  check((await page.locator(".qk-toast-slot[data-shown] .qk-toast-body").evaluateAll((all) => all.every((el) => Number(getComputedStyle(el).opacity) === 1))), "open, every toast shows its text")

  // crossing the gap between two toasts does not fold it
  const gapY = (unfolded[0].bottom + unfolded[1].top) / 2

  await page.mouse.move(unfolded[0].x + 20, gapY)
  await page.waitForTimeout(80)
  check((await page.locator(".qk-toasts[data-open]").count()) === 1, "the pile stays open across the gap between two toasts")
  await page.mouse.move(100, 100)
  await page.waitForTimeout(700)
  check((await page.locator(".qk-toasts[data-open]").count()) === 0, "and folds when the pointer goes")
  const refolded = await boxes()

  check(refolded[2].top - refolded[1].top < 14, "folded again")

  // the focus opens it too
  await front.focus()
  await page.waitForTimeout(500)
  check((await page.locator(".qk-toasts[data-open]").count()) === 1, "the focus opens the pile")
  await page.evaluate(() => document.activeElement?.blur())
  await page.waitForTimeout(500)
  check((await page.locator(".qk-toasts[data-open]").count()) === 0, "and folds when it goes")

  // motion is a transition of translate and scale, which a new target interrupts without a jump
  const transition = await front.locator("xpath=ancestor::li").evaluate((el) => getComputedStyle(el).transitionProperty)

  check(transition.includes("translate") && transition.includes("scale"), "the pile moves by a transition, which can be interrupted")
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
