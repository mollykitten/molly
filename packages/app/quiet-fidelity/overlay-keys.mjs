// The kit's floating things, driven the way a person drives them: Select and Menu from the keyboard (ArrowDown/ArrowUp open,
// Home/End jump, Escape closes and gives the focus back), a panel popover (a press inside keeps it, outside closes it, the
// topmost layer takes Escape first), where a panel lands next to the window's edge, the guarded confirmation and the one
// shown in the app's dialog stack. Lab stories only, so no server is needed.
//
//   LAB_URL=http://127.0.0.1:6417 node quiet-fidelity/overlay-keys.mjs
import { chromium } from "@playwright/test"
import { prepare } from "./prepare.mjs"

const base = process.env.LAB_URL ?? "http://127.0.0.1:6417"
const browser = await chromium.launch({ channel: "chrome" })
const failures = []
const check = (ok, what) => (ok ? console.log(`ok   ${what}`) : (console.log(`FAIL ${what}`), failures.push(what)))

async function open(id, viewport = { width: 1440, height: 900 }) {
  const page = await browser.newPage({ viewport })
  await prepare(page, { theme: "light" })
  await page.goto(`${base}/?id=quiet-kit-overlay--${id}&globals=theme:light`)
  await page.waitForSelector(".qk-page")

  return page
}

const focused = (page) => page.evaluate(() => document.activeElement?.textContent?.trim().replace(/\s+/g, " ") ?? "")
const isFocused = (locator) => locator.evaluate((el) => el === document.activeElement)

// ---- Select and Menu from the keyboard
{
  const page = await open("overview")
  const field = page.getByRole("button", { name: "Field", exact: true })

  check((await field.getAttribute("aria-controls")) === null, "a closed Select has no aria-controls")
  await field.focus()
  await page.keyboard.press("ArrowDown")
  await page.getByRole("listbox").waitFor()
  check((await field.getAttribute("aria-controls")) !== null && (await field.getAttribute("aria-expanded")) === "true", "ArrowDown on the button opens it, with aria-controls while open")
  await page.waitForTimeout(50)
  check((await focused(page)) === "main", `the chosen option has the focus (${await focused(page)})`)
  await page.keyboard.press("End")
  check((await focused(page)) === "dev", "End goes to the last option")
  await page.keyboard.press("Home")
  check((await focused(page)) === "main", "Home goes to the first option")
  await page.keyboard.press("Escape")
  await page.getByRole("listbox").waitFor({ state: "detached" })
  check(await isFocused(field), "Escape closes it and returns the focus to the button")
  check((await field.getAttribute("aria-controls")) === null, "aria-controls is gone again")

  const chip = page.getByRole("button", { name: "Permission mode", exact: true })

  await chip.focus()
  await page.keyboard.press("ArrowUp")
  await page.getByRole("listbox").waitFor()
  check((await focused(page)).startsWith("Accept edits"), "ArrowUp opens a chip too, on the chosen option")
  await page.keyboard.press("Escape")

  const menu = page.getByRole("button", { name: "Actions 3", exact: true })

  await menu.focus()
  await page.keyboard.press("ArrowDown")
  await page.getByRole("menu").waitFor()
  await page.waitForTimeout(50)
  check((await focused(page)) === "Rename", "ArrowDown opens a Menu on its first item")
  await page.keyboard.press("End")
  check((await focused(page)) === "Delete", "End goes to the last item of a Menu")
  await page.keyboard.press("Escape")
  check((await page.getByRole("menu").count()) === 0 && (await isFocused(menu)), "Escape closes the Menu and returns to its button")
  await page.close()
}

// ---- panel: presses, Escape layers, focus
{
  const page = await open("nested-escape")
  const panel = page.locator('[data-quiet="gitPopover"]')
  const confirm = page.locator('[data-quiet="gitMergeConfirm"]')
  const trigger = page.getByRole("button", { name: "Pull request", exact: true })

  await panel.waitFor()
  check((await panel.getAttribute("role")) === "dialog" && (await panel.getAttribute("aria-label")) === "Pull request", "the panel is a labelled dialog")
  check((await confirm.getAttribute("role")) === "alertdialog", "the inline confirmation is an alertdialog")
  check((await focused(page)) === "Cancel", "the focus is on Cancel, the safe answer")

  await panel.getByText("Pull request #51").click()
  check(await panel.isVisible(), "a press inside the panel does not close it")

  await page.getByRole("button", { name: "Merge method" }).click()
  await page.getByRole("listbox").waitFor()
  await page.keyboard.press("Escape")
  check((await page.getByRole("listbox").count()) === 0 && (await panel.isVisible()) && (await confirm.isVisible()), "Escape closes the select inside first, not the panel or the confirmation")
  await page.getByRole("button", { name: "Merge method" }).focus()
  await page.keyboard.press("Escape")
  check((await confirm.count()) === 0 && (await panel.isVisible()), "the next Escape closes the confirmation")
  await page.keyboard.press("Escape")
  check((await panel.count()) === 0, "the next Escape closes the panel")
  check(await isFocused(trigger), "and the focus returns to the trigger")

  await trigger.click()
  await panel.waitFor()
  await page.locator("h1, .qk-page-title").first().click()
  check((await panel.count()) === 0, "a press outside closes the panel")
  await page.close()
}

// ---- where a panel lands
{
  const page = await open("panel-clamped")
  const panel = page.locator(".qk-pop")
  const box = await panel.boundingBox()
  const width = 1440

  check(Boolean(box) && box.x >= 12 - 0.5 && box.x + box.width <= width - 12 + 0.5, `a panel anchored at the window's edge is pulled back in (${box?.x}..${box && box.x + box.width})`)
  await page.close()

  const above = await open("panel-above")
  const placed = await above.locator(".qk-pop").boundingBox()
  const at = await above.getByRole("button", { name: "Where to run", exact: true }).boundingBox()

  check(Boolean(placed && at) && placed.y + placed.height <= at.y, "placement top puts the panel above its trigger")
  check((await above.locator(".qk-portal").count()) === 1, "an anchored panel is mounted in the root, in a wrapper")

  // a focus that moves to something outside closes it (this story asks for that)
  const leaving = await open("panel-above")
  await leaving.locator(".qk-pop").waitFor()
  await leaving.waitForTimeout(100)
  check(await isFocused(leaving.locator(".qk-pop")), "a panel with nothing to focus takes the focus itself")
  await leaving.keyboard.press("Shift+Tab")
  check((await leaving.locator(".qk-pop").count()) === 1, "the focus going back to the trigger keeps it open: the trigger is part of it")
  await leaving.keyboard.press("Shift+Tab")
  await leaving.waitForTimeout(100)
  check((await leaving.locator(".qk-pop").count()) === 0, "closeOnBlur closes it when the focus leaves for something outside")
  await leaving.close()

  // a resize keeps it hung from the trigger
  await above.setViewportSize({ width: 1000, height: 900 })
  await above.waitForTimeout(100)
  const moved = await above.locator(".qk-pop").boundingBox()

  check(Boolean(moved) && moved.x + moved.width <= 1000, "after the window resizes the panel is still inside it")
  await above.close()
}

// ---- the guarded confirmation
{
  const page = await open("confirm-guarded")
  const confirm = page.locator('[data-quiet="worktree-remove"]')

  await confirm.waitFor()
  check(await confirm.isDisabled(), "an armed confirmation is dead while it waits")
  check(await isFocused(page.locator('[data-quiet="worktree-keep"]')), "the focus is on Keep")
  await page.keyboard.press("Enter")
  check((await page.getByRole("dialog").count()) === 0, "Enter on Keep closes it")
  await page.close()

  const again = await open("confirm-rearm")
  const remove = again.locator('[data-quiet="rearm-confirm"]')
  const keep = again.locator('[data-quiet="rearm-keep"]')

  await remove.waitFor()
  check(await remove.isEnabled(), "an unarmed confirmation is live at once")
  await remove.click()
  await again.waitForTimeout(50)
  check(await remove.isDisabled(), "asked again, the confirming button is dead for a moment")
  check(await isFocused(keep), "and the focus goes back to Keep")
  await again.waitForTimeout(700)
  check(await remove.isEnabled(), "after the wait it is live")
  await again.close()

  // Cancel is dead: Escape and a click on the scrim leave it open and do not call onCancel.
  const busy = await open("confirm-busy")
  const busySaid = busy.locator('[data-quiet="busy-said"]')

  await busy.locator('[data-quiet="busy-done"]').waitFor()
  check(await busy.locator('[data-quiet="busy-cancel"]').isDisabled(), "a busy confirmation has Cancel dead")
  await busy.keyboard.press("Escape")
  await busy.mouse.click(5, 5)
  await busy.waitForTimeout(200)
  check((await busy.getByRole("dialog").count()) === 1, "Escape and a click on the scrim leave it open")
  check((await busySaid.textContent())?.trim() === "nothing yet", "and do not call onCancel")
  await busy.locator('[data-quiet="busy-done"]').click()
  check((await busy.getByRole("dialog").count()) === 0, "its own button still closes it")
  await busy.close()

  const single = await open("confirm-single")
  check((await single.getByRole("dialog").getByRole("button").count()) === 1, "a single confirmation has one button")
  await single.close()
}

// ---- the dialog stack
{
  const page = await open("confirm-bridge")
  const said = page.locator('[data-quiet="bridge-said"]')

  await page.locator('[data-quiet="bridge-open"]').click()
  await page.locator('[data-quiet="bridge-cancel"]').waitFor()
  check(await isFocused(page.locator('[data-quiet="bridge-cancel"]')), "the bridged confirmation puts the focus on Keep")

  const dialog = page.getByRole("dialog", { name: "Remove the worktree?" })
  const box = await dialog.boundingBox()
  const color = await dialog.evaluate((el) => getComputedStyle(el).backgroundColor)

  check(Boolean(box) && box.width > 300 && box.width <= 440, `it has the kit's panel width (${box?.width})`)
  check(color !== "rgba(0, 0, 0, 0)", `and the kit's colors reach it (${color})`)
  await page.keyboard.press("Escape")
  await page.waitForTimeout(300)
  check((await said.textContent())?.trim() === "cancelled", "Escape cancels, once")

  await page.locator('[data-quiet="bridge-open"]').click()
  await page.locator('[data-quiet="bridge-cancel"]').waitFor()
  await page.locator('[data-quiet="bridge-confirm"]').click()
  await page.waitForTimeout(300)
  check((await said.textContent())?.trim() === "confirmed", "Remove confirms")
  check((await page.getByRole("dialog", { name: "Remove the worktree?" }).count()) === 0, "and the dialog is gone")
  await page.close()
}

// ---- the dialog stack, busy: the same
{
  const page = await open("confirm-bridge")
  const said = page.locator('[data-quiet="bridge-said"]')

  await page.locator('[data-quiet="bridge-busy-open"]').click()
  await page.locator('[data-quiet="bridge-busy-done"]').waitFor()
  await page.keyboard.press("Escape")
  await page.mouse.click(5, 5)
  await page.waitForTimeout(300)
  check((await page.getByRole("dialog", { name: "Removing the worktree" }).count()) === 1, "in the stack, Escape and the backdrop leave a busy confirmation open")
  check((await said.textContent())?.trim() === "nothing yet", "and do not cancel it")
  await page.locator('[data-quiet="bridge-busy-done"]').click()
  await page.waitForTimeout(300)
  check((await said.textContent())?.trim() === "done", "its own button answers")
  await page.close()
}

// ---- the real worktree cleanup dialog on the kit's Confirm, against a fake server
{
  const page = await open("cleanup-flow")
  const keep = page.locator('[data-quiet="worktree-keep"]')
  const remove = page.locator('[data-quiet="worktree-remove"]')

  await page.locator('[data-quiet="cleanup-open"]').click()
  await keep.waitFor()
  check(await isFocused(keep), "the cleanup dialog opens with the focus on Keep")
  check(await remove.isEnabled(), "Remove is live in the first phase")
  check((await page.getByRole("dialog").getByRole("heading").textContent())?.includes("worktree"), "it asks about the worktree")

  await remove.click()
  await page.getByRole("button", { name: /discard/i }).waitFor()
  check(await remove.isDisabled(), "asked again with force, Remove waits")
  check(await isFocused(keep), "and the focus is back on Keep")
  check((await remove.textContent())?.trim() !== "Remove", `the button now says something else (${(await remove.textContent())?.trim()})`)
  await page.waitForTimeout(1000)
  check(await remove.isEnabled(), "after the wait it is live")
  await remove.click()
  await page.waitForTimeout(300)
  check((await page.locator('[data-quiet="worktree-keep"]').count()) === 0, "the forced removal closes the dialog")
  await page.close()
}

await browser.close()
if (failures.length) process.exit(1)
