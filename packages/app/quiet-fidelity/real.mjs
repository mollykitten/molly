// Checks the REAL route tree in the running desktop app (Electron over CDP), not a fixture:
//   1. the shell is molly's: no upstream sidebar or tabs, the key boxes exist, the sizes that do not depend on content
//      (composer card, send button, mascot, sidebar width) match the artboard;
//   2. a stored theme id that no longer exists (an old upstream theme) starts the app on Quiet.
//
//   CDP=http://127.0.0.1:19333 node real.mjs      (start the app as quiet-fidelity/README.md says)
//   A packaged app has no dev server: APP_URL=oc://renderer/index.html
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
  await page.goto(process.env.APP_URL ?? "http://localhost:5173/index.html")
  await page.waitForTimeout(6000)

  // The window restores its last route; start from a screen with the new-session button.
  if (!(await page.getByRole("button", { name: "New session" }).count())) {
    await page.keyboard.press("Escape")
    await page.waitForTimeout(1500)
  }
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

// 1b. Settings under Quiet: molly's screen with its own navigation, Safety and Bench on the server's data, a way out.
//     SEEDED=1 when the app runs on a MOLLY_HOME seeded with `docs/molly/release.md`-style fixtures (six decisions, bench runs).
await reload("quiet", "dark")
await page.keyboard.press("Meta+,")
await page.waitForTimeout(2000)
console.log("-- real app, Settings under Quiet")
expect(
  await page.evaluate(() => document.querySelector('[data-quiet="root"]')?.dataset.screen === "settings" && !document.querySelector(".settings-screen")),
  "settings: the Quiet shell, not upstream's settings screen",
)
expect(
  (await page.evaluate(() => [...document.querySelectorAll(".q-nav--settings a")].map((a) => a.textContent).join("|"))) ===
    "Appearance|Models|Providers|Safety|Developer|Bench|About|Back to the app",
  "settings: the navigation is the artboards' items, Providers, About and the way back, no way into upstream's settings",
)
expect(await page.evaluate(() => !!document.querySelector('[data-quiet="previewSection"]')), "settings: Appearance shows its live preview")

const openPage = async (name) => {
  await page.locator(".q-nav--settings a", { hasText: new RegExp(`^${name}$`) }).click()
  await page.waitForTimeout(3500)
}

// Providers and About are Quiet pages too: the catalog of connectable providers comes from the server, OpenCode's own
// service is not offered, and nothing on either page is upstream's settings screen.
await openPage("Providers")
const providers = await page.evaluate(() => ({
  page: document.querySelector('[data-quiet="root"]')?.dataset.page,
  title: document.querySelector('[data-quiet="headerTitle"]')?.textContent,
  sections: ["connectedSection", "availableSection"].map((key) => !!document.querySelector(`[data-quiet="${key}"]`)),
  zen:
    !!document.querySelector('[data-provider="opencode"], [data-provider="opencode-go"]') ||
    /recommended|opencode zen|opencode go/i.test(document.querySelector(".qs-page")?.textContent ?? ""),
  upstream: !!document.querySelector(".settings-screen, .settings-tab-header"),
  scrollsSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
}))
expect(providers.page === "providers" && providers.title?.replace(/\s+/g, " ").trim() === "Settings · Providers", "providers: the page and its top bar")
expect(providers.sections.every(Boolean), "providers: the connected and connectable sections")
expect(!providers.zen && !providers.upstream, "providers: no Zen, no Recommended, no upstream settings")
expect(!providers.scrollsSideways, "providers: nothing reaches past the window")

await openPage("About")
expect(
  await page.evaluate(() => !!document.querySelector('[data-page="about"]') && /Molly/.test(document.querySelector('[data-page="about"]')?.textContent ?? "")),
  "about: the Quiet page names Molly",
)

await openPage("Safety")
const safety = await page.evaluate(() => {
  const column = document.querySelector(".qs-page")

  return {
    page: document.querySelector('[data-quiet="root"]')?.dataset.page,
    title: document.querySelector('[data-quiet="headerTitle"]')?.textContent,
    blocks: column ? [...column.children].map((el) => el.scrollHeight - el.clientHeight) : [],
    gaps: column ? [...column.children].slice(1).map((el, index) => Math.round(el.getBoundingClientRect().top - column.children[index].getBoundingClientRect().bottom)) : [],
    classes: document.querySelectorAll('[data-quiet="agentTable"] tbody tr').length,
    decisions: document.querySelectorAll('[data-quiet="decisionsTable"] tbody tr').length,
    verify: document.querySelectorAll('[data-quiet="verifyTable"] tbody tr').length,
    mode: [...document.querySelectorAll('[aria-label="Sandbox mode"] button')].find((b) => b.getAttribute("aria-pressed") === "true")?.textContent,
  }
})
expect(safety.page === "safety" && safety.title?.replace(/\s+/g, " ").trim() === "Settings · Safety", "safety: the page and its top bar")
expect(safety.blocks.every((overflow) => overflow <= 1) && safety.gaps.every((gap) => gap === 36), `safety: blocks are not squeezed, gaps ${safety.gaps.join(",")}`)
expect(safety.classes === 3, "safety: one row per agent class from the server")
expect(["Ask", "On", "Off"].includes(safety.mode), `safety: the sandbox mode comes from the server (${safety.mode})`)
if (process.env.SEEDED) expect(safety.decisions === 6, `safety: the seeded decisions (${safety.decisions})`)

await openPage("Bench")
const bench = await page.evaluate(() => ({
  page: document.querySelector('[data-quiet="root"]')?.dataset.page,
  runs: document.querySelectorAll('[data-quiet="runsTable"] tbody tr').length,
  compare: document.querySelectorAll('[data-quiet="compareTable"] tbody tr').length,
}))
expect(bench.page === "bench", "bench: the page")
if (process.env.SEEDED) expect(bench.runs === 4 && bench.compare > 1, `bench: the seeded runs and a comparison (${bench.runs} runs, ${bench.compare} rows)`)

// Models on the server's `molly.models` RPC. `MOLLY_HOME=<dir>` (the app's home) lets the check read the file the page wrote.
await openPage("Models")
const models = await page.evaluate(() => ({
  page: document.querySelector('[data-quiet="root"]')?.dataset.page,
  title: document.querySelector('[data-quiet="headerTitle"]')?.textContent,
  roles: document.querySelectorAll('[data-quiet="rolesTable"] tbody tr').length,
  caps: document.querySelectorAll('[data-quiet="capsTable"] tbody tr').length,
  slots: document.querySelectorAll('[data-quiet="slotsSection"] .qs-row').length,
  error: document.querySelector(".qs-empty, .qs-error")?.textContent ?? "",
}))
expect(models.page === "models" && models.title?.replace(/\s+/g, " ").trim() === "Settings · Models", "models: the page and its top bar")
expect(models.roles === 7 && models.caps === 3 && models.slots === 3, `models: roles, caps and slots from the server (${models.roles}, ${models.caps}, ${models.slots}) ${models.error}`)

// A write through the page reaches the user's routing file and comes back as the answer.
await page.locator('tr[data-cap="day"]').getByRole("button", { name: "Change your cap for Today" }).click()
await page.locator(".qs-input").fill("4")
await page.keyboard.press("Enter")
await page.waitForTimeout(1500)
expect((await page.locator('tr[data-cap="day"]').innerText()).replace(/\s+/g, " ").includes("$4 "), "models: a cap set on the page is the answer the server gave back")

if (process.env.MOLLY_HOME) {
  const file = join(process.env.MOLLY_HOME, "routing", "settings.json")
  expect(JSON.parse(readFileSync(file, "utf8")).caps?.day === 4, "models: the cap is in the user's routing file")
}

await page.locator('tr[data-cap="day"]').getByRole("button", { name: "Change your cap for Today" }).click()
await page.locator(".qs-input").fill("")
await page.keyboard.press("Enter")
await page.waitForTimeout(1500)
expect((await page.locator('tr[data-cap="day"]').innerText()).replace(/\s+/g, " ").startsWith("Today None"), "models: clearing the cap removes it")

await page.keyboard.press("Escape")
await page.waitForTimeout(1500)
expect(await page.evaluate(() => document.querySelector('[data-quiet="root"]')?.dataset.screen !== "settings"), "settings: Escape leaves them")

// 2. A theme chosen before the other bundled themes were removed: the window starts on Quiet, never upstream's shell.
await reload("oc-2", "dark")
const stale = await page.evaluate(() => ({
  quiet: !!document.querySelector('[data-quiet="root"]'),
  theme: document.documentElement.dataset.theme,
  tabs: [...document.querySelectorAll('[data-slot="titlebar-tabs"]')].some((el) => el.getClientRects().length > 0),
  wordmark: !!document.querySelector('[data-component="new-session-wordmark"]'),
}))
console.log("-- real app, stale stored theme (oc-2)")
expect(stale.quiet && stale.theme === "quiet", `stale theme: the window starts on Quiet (${stale.theme})`)
expect(!stale.tabs && !stale.wordmark, "stale theme: no upstream tab strip or wordmark")

await reload("quiet", "light")
await browser.close()
process.exitCode = failures.length ? 1 : 0
console.log(failures.length ? `${failures.length} checks failed` : "all real-app checks passed")
