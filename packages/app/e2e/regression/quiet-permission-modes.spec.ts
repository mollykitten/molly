import { expect, test, type Locator, type Page } from "@playwright/test"
import { provider } from "../utils/app"
import { assistantMessage, textPart, userMessage, userText } from "../utils/timeline"
import { mockWorkspace, openDraft, openSession } from "../utils/workspace"

// The four permission modes (Manual, Accept edits, Auto, Bypass permissions) in molly's Quiet shell: the picker in the
// composer, Shift+Tab in the editor, the badge in the session header, and the quiet lines a model's answers leave in the
// transcript in Auto mode.
//
// The server here is a mock that plays the sandbox plugin's `molly.sandbox` RPC; what the plugin does with each mode is
// covered by `packages/plugins/molly-sandbox/test`. What this spec holds is what the window shows and sends.

const NAME = "QuietPermissionModes"

const sessionID = "ses_permission_modes"

const model = { id: "quiet-model", name: "Quiet Model" }

type Mode = "manual" | "acceptEdits" | "auto" | "bypass"

const asMode = (mode: Mode): Mode => mode

const LABEL: Record<Mode, string> = { manual: "Manual", acceptEdits: "Accept edits", auto: "Auto", bypass: "Bypass permissions" }

/** A `molly.sandbox` that keeps one session's mode and records every `setPermissionMode` the window sends. */
function sandbox(start: Mode = "manual") {
  const sets: Mode[] = []
  const sessions: string[] = []
  const state = { mode: start, sets, sessions }

  const onRpc = ({ rpcID, method, input }: { rpcID: string; method: string; input: unknown }) => {
    if (rpcID !== "molly.sandbox") return undefined

    if (method === "status") return { mode: "on", network: false, permissionMode: state.mode }

    if (method === "setPermissionMode") {
      // SAFETY: the window sends the RPC's input, `{ sessionID, mode }`.
      const { mode, sessionID: target } = input as { sessionID: string; mode: Mode }

      state.mode = mode
      state.sessions.push(target)
      state.sets.push(mode)

      return { permissionMode: mode }
    }

    return undefined
  }

  return { state, onRpc }
}

async function open(page: Page, fake: ReturnType<typeof sandbox>, messages: readonly unknown[] = []) {
  const workspace = await openSession(page, {
    name: NAME,
    provider: provider(model),
    sessions: [{ id: sessionID, title: "Permission modes", model: { id: model.id, providerID: "opencode" } }],
    // SAFETY: the messages are built with the timeline helpers, or are synthetic messages in the same wire shape.
    pageMessages: () => ({ items: messages as never[] }),
    onRpc: fake.onRpc,
  })

  return workspace
}

const chip = (page: Page) => page.getByRole("button", { name: "Permission mode" })

const colorOf = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).color)

const badge = (page: Page) => page.locator('[data-slot="status-permission"]')

async function expectMode(page: Page, mode: Mode) {
  await expect(chip(page)).toContainText(LABEL[mode])
  await expect(badge(page)).toHaveText(LABEL[mode])
  await expect(badge(page)).toHaveAttribute("data-mode", mode)
}

test("Shift+Tab in the editor walks Manual, Accept edits, Auto and back to Manual; Bypass permissions is passed by", async ({ page }) => {
  const fake = sandbox("manual")
  const { editor } = await open(page, fake)

  await expectMode(page, "manual")
  await editor.focus()

  for (const mode of ["acceptEdits", "auto", "manual"] as const) {
    await page.keyboard.press("Shift+Tab")
    await expectMode(page, mode)
  }

  // Each step went to the server, and the focus stayed in the editor.
  await expect.poll(() => fake.state.sets).toEqual(["acceptEdits", "auto", "manual"])
  await expect(editor).toBeFocused()
  await expect(chip(page)).not.toHaveClass(/composer-permission-warn/)
  await expect(badge(page)).not.toHaveAttribute("data-state", "warning")
})

test("choosing Bypass permissions from the menu shows it in the warning tone, and Shift+Tab goes on from it", async ({ page }) => {
  const fake = sandbox("auto")
  const { editor } = await open(page, fake)

  await expectMode(page, "auto")

  const calm = await colorOf(chip(page))

  await chip(page).click()

  const menu = page.getByRole("menu")
  await expect(menu.getByRole("menuitemradio")).toHaveText([
    /^Manual\s*Ask before actions/,
    /^Accept edits\s*Edits and simple file commands in the session's folders go through/,
    /^Auto\s*A model answers the questions/,
    /^Bypass permissions\s*No questions\. The sandbox stays on/,
  ])
  await expect(menu.getByRole("menuitemradio", { name: /^Bypass permissions/ })).toHaveAttribute("data-tone", "warn")

  // The warning token reaches the pixels: the menu item and the chip differ from the calm ones and match the badge.
  const calmItem = await colorOf(menu.getByRole("menuitemradio", { name: /^Auto/ }))
  const warnItem = await colorOf(menu.getByRole("menuitemradio", { name: /^Bypass permissions/ }))

  expect(warnItem).not.toBe(calmItem)
  await menu.getByRole("menuitemradio", { name: /^Bypass permissions/ }).click()

  await expectMode(page, "bypass")
  await expect(chip(page)).toHaveClass(/composer-permission-warn/)
  await expect(badge(page)).toHaveAttribute("data-state", "warning")

  const warn = await colorOf(chip(page))

  expect(warn).not.toBe(calm)
  expect(warn).toBe(await colorOf(badge(page)))
  expect(warn).toBe(warnItem)

  await editor.focus()
  await page.keyboard.press("Shift+Tab")
  await expectMode(page, "manual")

  // Chosen once, it is part of the walk from then on.
  for (const mode of ["acceptEdits", "auto", "bypass"] as const) {
    await page.keyboard.press("Shift+Tab")
    await expectMode(page, mode)
  }

  expect(fake.state.sets).toEqual(["bypass", "manual", "acceptEdits", "auto", "bypass"])
})

test("a model's answers in Auto mode are quiet lines in the transcript; a declined one gives its reason", async ({ page }) => {
  const created = 1700000000000
  const ask = userMessage([userText("Check the status and delete the old branch.", { id: "prt_ask" })], { id: "msg_ask", created })

  const line = (id: string, decision: "allow" | "deny", description: string, offset: number) => ({
    id,
    type: "synthetic" as const,
    time: { created: created + offset },
    text: "A permission question was answered by the Auto reviewer.",
    description,
    metadata: { source: "molly.permission", decision },
  })

  const reply = assistantMessage([textPart("prt_reply", "The status is clean. I left the branch alone.")], {
    id: "msg_reply",
    parentID: ask.id,
    created: created + 3000,
  })

  await open(page, sandbox("auto"), [
    ask,
    line("msg_allow", "allow", "Auto allowed `git status`", 1000),
    line("msg_deny", "deny", "Auto declined: deleting a remote branch is outside this task", 2000),
    reply,
  ])

  const lines = page.locator('[data-quiet="permissionNote"]')
  await expect(lines).toHaveCount(2)
  await expect(lines.nth(0)).toHaveText("Auto allowed git status")
  await expect(lines.nth(0)).toHaveAttribute("data-tone", "allow")
  await expect(lines.nth(0).locator("code")).toHaveText("git status")
  await expect(lines.nth(1)).toHaveText("Auto declined: deleting a remote branch is outside this task")
  await expect(lines.nth(1)).toHaveAttribute("data-tone", "deny")

  // They are lines, not cards: nothing to press, no Open button.
  await expect(lines.getByRole("button")).toHaveCount(0)
  await expect(page.locator('[data-quiet="approval"]')).toHaveCount(0)
  await expect(page.locator('[data-quiet="sessionNote"]')).toHaveCount(0)
})

test("in Accept edits the window draws no approval card of its own: it shows only what the server asks", async ({ page }) => {
  const fake = sandbox("acceptEdits")
  await open(page, fake)

  await expectMode(page, "acceptEdits")
  await expect(page.locator('[data-quiet="approval"]')).toHaveCount(0)
  expect(fake.state.sets).toEqual([])
})

test("without the sandbox plugin there is no picker and no badge, and Shift+Tab does nothing in the editor", async ({ page }) => {
  const { editor } = await open(page, { state: sandbox().state, onRpc: () => undefined })

  await expect(chip(page)).toHaveCount(0)
  await expect(badge(page)).toHaveCount(0)
  await editor.focus()
  await page.keyboard.press("Shift+Tab")
  await expect(editor).not.toBeFocused()
})

/** The `molly.settings` answer the draft reads its default mode from: the Safety state with the one field that matters. */
const safety = (defaultMode: Mode) => ({
  sandbox: {
    supported: true,
    defaultMode,
    sandboxOff: false,
    mode: "ask",
    network: false,
    keychain: false,
    writable: [],
    neverReadable: [],
    classes: [],
    prodHosts: [],
    grayCases: false,
    file: "~/.molly/sandbox/config.json",
  },
  judge: { mode: "off", userMode: "off", overriddenByProject: false, models: [], maxRounds: 3 },
  verify: { directory: "C:/OpenCode/QuietPermissionModes", file: ".molly/verify.json", state: "missing", commands: [] },
  decisionsFile: "~/.molly/sandbox/decisions.jsonl",
  home: "/Users/me/.molly",
})

test("a new session's picker starts at the default mode of Settings and the choice becomes the session's mode once it exists", async ({ page }) => {
  const fake = sandbox("manual")
  const created: string[] = []

  const draft = await openDraft(page, {
    name: NAME,
    provider: provider(model),
    onRpc: (call) => (call.rpcID === "molly.settings" && call.method === "safety" ? safety("acceptEdits") : fake.onRpc(call)),
    onSessionCreate: (body) => void created.push(String(body.id)),
  })

  // There is no session to read, so the mode is the default from Settings, and no header badge yet.
  await expect(chip(page)).toContainText("Accept edits")
  await draft.editor.focus()
  await page.keyboard.press("Shift+Tab")
  await expect(chip(page)).toContainText("Auto")
  expect(fake.state.sets).toEqual([])

  await draft.editor.fill("Fix the VPN timeout")
  await page.locator('[data-action="composer-submit"]').click()

  await expect.poll(() => created.length).toBe(1)
  await expect.poll(() => fake.state.sets).toEqual(["auto"])
  expect(fake.state.sessions).toEqual(created)
})

test("Settings: Safety chooses the default mode, and Developer's switch asks before it takes the sandbox away", async ({ page }) => {
  const state = { defaultMode: asMode("manual"), sandboxOff: false }
  const patches: unknown[] = []

  const onRpc = ({ rpcID, method, input }: { rpcID: string; method: string; input: unknown }) => {
    if (rpcID !== "molly.settings") return undefined

    if (method === "decisions") return { items: [] }

    if (method === "benchRuns") return { dir: "~/.molly/bench/runs", runs: [] }

    if (method === "updateSandbox") {
      // SAFETY: the window sends the RPC's input, `{ patch }`, with the two fields this test changes.
      const { patch } = input as { patch: { defaultMode?: Mode; sandboxOff?: boolean } }

      patches.push(patch)
      state.defaultMode = patch.defaultMode ?? state.defaultMode
      state.sandboxOff = patch.sandboxOff ?? state.sandboxOff
    }

    return { ...safety(state.defaultMode), sandbox: { ...safety(state.defaultMode).sandbox, sandboxOff: state.sandboxOff } }
  }

  await mockWorkspace(page, { name: NAME, sessions: [], provider: provider(model), onRpc })
  await page.goto("/")
  await page.locator('[data-quiet="navSettings"]').click()
  await page.locator('[data-quiet="settingsNav"]').getByRole("link", { name: "Safety", exact: true }).click()

  const segment = page.getByRole("group", { name: "Default permission mode" })
  await expect(segment.getByRole("button")).toHaveText(["Manual", "Accept edits", "Auto", "Bypass permissions"])
  await expect(segment.getByRole("button", { name: "Manual" })).toHaveAttribute("aria-pressed", "true")
  await segment.getByRole("button", { name: "Auto" }).click()
  await expect(segment.getByRole("button", { name: "Auto" })).toHaveAttribute("aria-pressed", "true")
  expect(patches).toEqual([{ defaultMode: "auto" }])

  // Bypass permissions as the default reaches sessions that have no mode of their own, so it asks first.
  await segment.getByRole("button", { name: "Bypass permissions" }).click()
  await expect(page.getByRole("alertdialog")).toContainText("will ask nothing")
  expect(patches).toEqual([{ defaultMode: "auto" }])
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click()
  await expect(page.getByRole("alertdialog")).toHaveCount(0)
  await expect(segment.getByRole("button", { name: "Auto" })).toHaveAttribute("aria-pressed", "true")
  expect(patches).toEqual([{ defaultMode: "auto" }])
  await segment.getByRole("button", { name: "Bypass permissions" }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Make it the default" }).click()
  await expect(segment.getByRole("button", { name: "Bypass permissions" })).toHaveAttribute("aria-pressed", "true")
  expect(patches).toEqual([{ defaultMode: "auto" }, { defaultMode: "bypass" }])
  await segment.getByRole("button", { name: "Manual" }).click()

  // The sandbox is not a mode: its switch is on the Developer page, and turning it off asks first.
  await page.locator('[data-quiet="settingsNav"]').getByRole("link", { name: "Bench", exact: true }).click()

  const off = page.getByRole("switch", { name: "Run commands without the sandbox" })
  await expect(off).toHaveAttribute("aria-checked", "false")
  await off.click()
  await expect(page.getByRole("alertdialog")).toContainText("Turn the sandbox off for every agent?")
  expect(patches).toEqual([{ defaultMode: "auto" }, { defaultMode: "bypass" }, { defaultMode: "manual" }])
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click()
  await expect(page.getByRole("alertdialog")).toHaveCount(0)

  await off.click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Turn off" }).click()
  await expect(off).toHaveAttribute("aria-checked", "true")
  expect(patches).toEqual([{ defaultMode: "auto" }, { defaultMode: "bypass" }, { defaultMode: "manual" }, { sandboxOff: true }])
})

test("a session that could not be put in the mode the user chose does not get their first prompt", async ({ page }) => {
  test.setTimeout(60_000)
  const fake = sandbox("manual")
  const created: string[] = []
  const prompts: unknown[] = []

  const draft = await openDraft(page, {
    name: NAME,
    provider: provider(model),
    // The plugin never answers `setPermissionMode` (the mock fails it): the first write is tried again, then given up.
    onRpc: (call) =>
      call.rpcID === "molly.settings" && call.method === "safety"
        ? safety("manual")
        : call.rpcID === "molly.sandbox" && call.method === "setPermissionMode"
          ? undefined
          : fake.onRpc(call),
    onSessionCreate: (body) => void created.push(String(body.id)),
    onPrompt: (prompt) => void prompts.push(prompt),
  })

  await expect(chip(page)).toContainText("Manual")
  await chip(page).click()
  await page.getByRole("menuitemradio", { name: /^Bypass permissions/ }).click()
  await draft.editor.fill("Delete the old branch")
  await page.locator('[data-action="composer-submit"]').click()

  await expect.poll(() => created.length).toBe(1)
  await expect(page.getByText(/could not be put in the permission mode you chose/)).toBeVisible({ timeout: 30_000 })
  expect(prompts).toEqual([])
  expect(fake.state.sets).toEqual([])
})
