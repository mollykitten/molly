// The grid of the rest of Quiet, next to the Settings grid (`real-settings-grid.mjs`): the transcript, the sidebar and the
// popovers, measured on the Lab stories in both themes. All of them are built from the kit, so the numbers must agree:
//
//   transcript  every block of a reply starts at one left edge and the blocks sit one flow gap apart (`--qk-flow-gap`)
//   sidebar     the rows of one list share a left edge and one height
//   popovers    the options of a popover start at one inner edge, are one height, and the popover stays inside the window
//
//   LAB_URL=http://127.0.0.1:6418 node quiet-fidelity/layout-grid.mjs     (Lab running, see README.md)
//   OUT=<dir>  also writes a picture of every measured story in every theme.
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "@playwright/test"
import { prepare } from "./prepare.mjs"

const base = process.env.LAB_URL ?? "http://127.0.0.1:6418"
const out = process.env.OUT
if (out) mkdirSync(out, { recursive: true })

const TOLERANCE = 1
const near = (a, b) => Math.abs(a - b) <= TOLERANCE
const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}

const browser = await chromium.launch({ channel: "chrome" })

for (const theme of ["light", "dark"]) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", deviceScaleFactor: 1 })
  const page = await context.newPage()
  await prepare(page, { theme })

  const open = async (id) => {
    await page.goto(`${base}/?id=${id}&globals=theme:${theme}`)
    await page.locator(".q-root").first().waitFor({ timeout: 30000 })
    await page.waitForTimeout(900)
  }
  const shot = (name) => (out ? page.screenshot({ path: join(out, `${name}.${theme}.png`) }) : undefined)

  // ---- transcript ----
  await open("quiet-shell--session")
  await shot("grid-transcript")
  const transcript = await page.evaluate(() => {
    const card = document.querySelector(".q-assistant .qk-card")
    const column = card?.parentElement

    if (!column) return undefined

    // The reply's own row (copy, the turn's numbers) hangs under it, out of the flow (position: absolute): not a block.
    const kids = [...column.children].filter((el) => el.getBoundingClientRect().height > 0 && getComputedStyle(el).position !== "absolute")
    const rects = kids.map((el) => el.getBoundingClientRect())

    return {
      blocks: kids.length,
      lefts: rects.map((rect) => rect.left),
      gaps: rects.slice(1).map((rect, index) => rect.top - rects[index].bottom),
      flow: parseFloat(getComputedStyle(column).rowGap),
      body: getComputedStyle(column).fontSize,
    }
  })

  expect(!!transcript && transcript.blocks > 2, `${theme} transcript: a reply of kit blocks (${transcript?.blocks})`)
  if (transcript) {
    expect(transcript.lefts.every((x) => near(x, transcript.lefts[0])), `${theme} transcript: every block starts at one left edge (${transcript.lefts[0].toFixed(1)})`)
    expect(transcript.gaps.every((gap) => near(gap, transcript.flow)), `${theme} transcript: the blocks sit one flow gap apart, ${transcript.flow}px (${transcript.gaps.map((gap) => gap.toFixed(1)).join(", ")})`)
  }

  // ---- reply headings ----
  await open("quiet-kit-transcript--transcript")
  await shot("grid-headings")
  const heads = await page.evaluate(() => {
    const prose = document.querySelector('[data-quiet="markdownHeadings"]')
    const size = (selector) => parseFloat(getComputedStyle(prose.querySelector(selector)).fontSize)

    return { h1: size("h1"), h2: size("h2"), h3: size("h3"), body: size("p") }
  })

  expect(heads.h1 > heads.h2 && heads.h2 > heads.h3 && heads.h3 > heads.body, `${theme} headings: h1 > h2 > h3 > body (${heads.h1}, ${heads.h2}, ${heads.h3}, ${heads.body})`)

  // ---- sidebar ----
  await open("quiet-shell--session")
  const side = await page.evaluate(() => {
    const items = [...document.querySelectorAll(".qk-sidenav .qk-nav-group .qk-nav-item")].filter((el) => el.getBoundingClientRect().height > 0)
    const rects = items.map((el) => el.getBoundingClientRect())

    return { rows: items.length, lefts: rects.map((rect) => rect.left), heights: rects.map((rect) => rect.height), width: document.querySelector(".qk-sidenav")?.getBoundingClientRect().width }
  })

  expect(side.rows > 2, `${theme} sidebar: a list of rows (${side.rows})`)
  expect(side.lefts.every((x) => near(x, side.lefts[0])), `${theme} sidebar: every row starts at one left edge (${side.lefts[0]?.toFixed(1)})`)
  expect(side.heights.every((h) => near(h, side.heights[0])), `${theme} sidebar: every row is one height (${side.heights.map((h) => h.toFixed(0)).join(", ")})`)

  // ---- the sidebar's search row ----
  // The search is one more row: its icon and text on the place rows' columns, its menu at the x of the sessions' dots, a step
  // between it and the first section's heading.
  await open("quiet-sidebar--many")
  await shot("grid-sidebar-search")
  const search = await page.evaluate(() => {
    const rect = (el) => el?.getBoundingClientRect()
    const inbox = document.querySelector('[data-quiet="navInbox"]')
    const row = document.querySelector('[data-quiet="sidebarSearch"]')

    return {
      icon: [rect(row?.querySelector(".qk-navsearch-icon"))?.left, rect(inbox?.querySelector(".qk-nav-leading"))?.left],
      text: [rect(row?.querySelector("input"))?.left, rect(inbox?.querySelector(".qk-nav-text"))?.left],
      height: [rect(row)?.height, rect(inbox)?.height],
      menu: [rect(row?.querySelector('[data-quiet="sidebarTools"]'))?.right, rect(document.querySelector(".qk-session-actions .qk-icon-button"))?.right],
      step: rect(document.querySelector(".qk-nav-section"))?.top - rect(row)?.bottom,
    }
  })

  for (const key of ["icon", "text", "height", "menu"]) {
    const [mine, theirs] = search[key]

    expect(mine !== undefined && theirs !== undefined && near(mine, theirs), `${theme} sidebar search: its ${key} lines up with the rows' (${mine?.toFixed(1)}, ${theirs?.toFixed(1)})`)
  }

  expect(search.step >= 6, `${theme} sidebar search: a step before the first section (${search.step?.toFixed(1)})`)

  // ---- the sidebar's group headings ----
  // A stack of folded groups is a list of rows: the step between two headings is the step between two place rows (Inbox,
  // Automations). The dots of a group's menu take the place of its count, so the two never show at once, at rest, on hover, on
  // focus and with the menu open; an open group's name stops before the dots.
  await open("quiet-sidebar--folded")
  await shot("grid-sidebar-groups")
  const groups = await page.evaluate(() => {
    const top = (el) => el?.getBoundingClientRect().top
    const rows = [...document.querySelectorAll('[data-quiet^="nav"]')].filter((el) => el.classList.contains("qk-nav-item"))
    const heads = [...document.querySelectorAll(".qk-nav-section:not([data-expanded]) > .qk-nav-section-head")]
    const folded = heads.map((el) => top(el))

    return {
      row: rows.length > 1 ? top(rows[1]) - top(rows[0]) : undefined,
      steps: folded.slice(1).map((y, index) => y - folded[index]),
      heights: heads.map((el) => el.getBoundingClientRect().height),
    }
  })

  expect(groups.row !== undefined && groups.steps.length > 2, `${theme} sidebar groups: a stack of folded headings (${groups.steps.length + 1}), the rows to compare with (${groups.row})`)
  expect(groups.steps.every((y, index) => index === 0 || near(y, groups.row)), `${theme} sidebar groups: folded headings step like rows (${groups.steps.map((y) => y.toFixed(0)).join(", ")}; rows ${groups.row})`)

  // The column at the list's end: what a group shows there (its count, the dots that replace it) ends at one x, the one of a
  // session row's mark and dots. Measured on the ink (the digits, the three circles), not on the boxes around them.
  const column = () =>
    page.evaluate(() => {
      const text = (el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return range.getBoundingClientRect().right
      }
      const ink = (el) => Math.max(...[...el.querySelectorAll("svg circle")].map((circle) => circle.getBoundingClientRect().right))
      const all = (selector, measure) => [...document.querySelectorAll(selector)].map(measure)

      return {
        counts: all(".qk-nav-section-count", text),
        groupDots: all(".qk-nav-section-actions", ink),
        sessionDots: all(".qk-session-actions", ink),
        marks: all(".qk-session .qk-nav-trailing > *", (el) => el.getBoundingClientRect().right),
      }
    })
  const ends = (name, xs, x) =>
    expect(xs.length > 0 && xs.every((value) => near(value, x)), `${theme} sidebar column: ${name} end at the dots' x (${[...new Set(xs.map((value) => value.toFixed(1)))].join(", ")}; dots ${x?.toFixed(1)})`)

  const folded = await column()
  ends("folded groups' counts", folded.counts, folded.groupDots[0])

  await open("quiet-sidebar--many")
  const many = await column()
  ends("the counts", many.counts, many.groupDots[0])
  ends("the groups' dots", many.groupDots, many.sessionDots[0])
  ends("the session rows' marks", many.marks, many.groupDots[0])
  await open("quiet-sidebar--folded")

  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  const state = (name) =>
    page.evaluate((name) => {
      const section = [...document.querySelectorAll(".qk-nav-section")].find((el) => el.querySelector(".qk-nav-section-label")?.textContent === name)
      const count = section?.querySelector(".qk-nav-section-count")
      const dots = section?.querySelector(".qk-nav-section-actions")
      const label = section?.querySelector(".qk-nav-section-label")
      const box = (el) => (el ? el.getBoundingClientRect().toJSON() : undefined)

      return {
        count: box(count),
        dots: box(dots),
        countShown: count ? getComputedStyle(count).visibility !== "hidden" : false,
        dotsShown: dots ? getComputedStyle(dots).opacity !== "0" : false,
        labelEnd: label ? label.getBoundingClientRect().right - parseFloat(getComputedStyle(label).paddingRight) : undefined,
      }
    }, name)
  const apart = (name, at, now) => {
    // Whichever of the two is on screen, it is the only one: when both are laid out over each other, one is hidden.
    const both = now.count && now.dots && overlap(now.count, now.dots)

    expect(!(both && now.countShown && now.dotsShown), `${theme} sidebar groups: ${name} ${at}: the count and the dots are never both shown`)
  }

  const molly = page.locator(".qk-nav-section").filter({ hasText: "molly" }).first()
  const rest = await state("molly")
  apart("molly", "at rest", rest)
  expect(rest.countShown && !rest.dotsShown, `${theme} sidebar groups: molly at rest shows its count, not the dots`)

  await molly.hover()
  await page.waitForTimeout(300)
  const hover = await state("molly")
  apart("molly", "on hover", hover)
  expect(hover.dotsShown && !hover.countShown, `${theme} sidebar groups: molly on hover shows the dots in place of the count`)

  await page.mouse.move(700, 450)
  await molly.getByRole("button", { name: /actions/i }).focus({ timeout: 2000 }).catch(() => undefined)
  await page.keyboard.press("Tab")
  await page.keyboard.press("Shift+Tab")
  await page.waitForTimeout(300)
  const focus = await state("molly")
  apart("molly", "on focus", focus)
  expect(focus.dotsShown && !focus.countShown, `${theme} sidebar groups: molly on focus shows the dots in place of the count`)

  await molly.locator(".qk-nav-section-actions button").click()
  await page.mouse.move(700, 450)
  await page.waitForTimeout(300)
  const menu = await state("molly")
  apart("molly", "with its menu open", menu)
  expect(menu.dotsShown && !menu.countShown, `${theme} sidebar groups: molly with its menu open shows the dots in place of the count`)
  await page.keyboard.press("Escape")

  const open1 = page.locator(".qk-nav-section[data-expanded]").filter({ has: page.locator(".qk-nav-section-actions") }).first()
  const openName = await open1.locator(".qk-nav-section-label").textContent()
  await open1.hover()
  await page.waitForTimeout(300)
  const opened = await state(openName)
  expect(opened.dots && opened.labelEnd !== undefined && opened.labelEnd <= opened.dots.left + 4, `${theme} sidebar groups: an open group's name stops before the dots (${opened.labelEnd?.toFixed(1)}, ${opened.dots?.left.toFixed(1)})`)

  // ---- the top bar across screens ----
  // One bar height, so the sidebar starts at one y on Home and in a session.
  const bar = async (id) => {
    await open(id)
    return page.evaluate(() => {
      const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect()
      return { bar: rect('[data-quiet="topbar"]')?.height, nav: rect(".qk-sidenav")?.top }
    })
  }
  const home = await bar("quiet-shell--home")
  const session = await bar("quiet-shell--session")

  expect(near(home.bar, session.bar), `${theme} top bar: one height on Home and in a session (${home.bar}, ${session.bar})`)
  expect(home.nav !== undefined && near(home.nav, session.nav), `${theme} top bar: the sidebar starts at one y (${home.nav}, ${session.nav})`)

  // ---- popovers ----
  await open("quiet-kit-places--place")
  await page.locator('[data-action="prompt-worktree"]').click()
  await page.locator('[data-quiet="place-popover"]').waitFor()
  await page.waitForTimeout(400)
  await shot("grid-popover-place")

  const popover = await page.evaluate(() => {
    const pop = document.querySelector('[data-quiet="place-popover"]')
    const box = pop.getBoundingClientRect()
    const options = [...pop.querySelectorAll('[role="option"], [role="radio"], .qk-choice')].map((el) => el.getBoundingClientRect())

    return {
      options: options.length,
      lefts: options.map((rect) => rect.left - box.left),
      heights: options.map((rect) => rect.height),
      inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    }
  })

  expect(popover.options > 1, `${theme} popover: a list of options (${popover.options})`)
  expect(popover.lefts.every((x) => near(x, popover.lefts[0])), `${theme} popover: every option starts at one inner edge (${popover.lefts[0]?.toFixed(1)})`)
  expect(popover.heights.every((h) => near(h, popover.heights[0])), `${theme} popover: every option is one height (${popover.heights.map((h) => h.toFixed(0)).join(", ")})`)
  expect(popover.inside, `${theme} popover: inside the window`)

  await context.close()
}

await browser.close()

if (failures.length) {
  console.log(`\n${failures.length} failed`)
  process.exit(1)
}
console.log("\nall ok")
