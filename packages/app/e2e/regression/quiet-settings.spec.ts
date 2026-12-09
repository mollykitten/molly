import { expect, test, type Page } from "@playwright/test"
import pkg from "../../package.json" with { type: "json" }
import { provider } from "../utils/app"
import { fakeExtensions, FAKE_MCP } from "../utils/extensions"
import { mockWorkspace, type WorkspaceInput } from "../utils/workspace"

// Settings in molly's Quiet shell: Providers connects and disconnects a key, Appearance changes the theme, About says
// what the app is.

const integrations = [
  { id: "openai", name: "OpenAI", methods: [{ type: "key" }], connections: [] },
  {
    id: "anthropic",
    name: "Anthropic",
    methods: [{ type: "key" }],
    connections: [{ type: "credential", id: "crd_work", label: "Work key", method: "key" }],
  },
]

async function openPage(page: Page, name: string, input: Partial<WorkspaceInput> = {}) {
  await mockWorkspace(page, { name: "QuietSettings", sessions: [], provider: provider(), ...input })
  await page.goto("/")
  // The first start may still be settling Home: click until the Settings pages show.
  await expect(async () => {
    if (!(await page.locator('[data-quiet="settingsNav"]').isVisible())) await page.locator('[data-quiet="navSettings"]').click()
    await expect(page.locator('[data-quiet="settingsNav"]')).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  await page.locator('[data-quiet="settingsNav"]').getByRole("link", { name, exact: true }).click()
  await expect(page.locator('[data-quiet="navActive"]')).toHaveText(name)
}

test("Providers lists what is connected and what can be", async ({ page }) => {
  await openPage(page, "Providers", { integrations })

  const connected = page.locator('[data-quiet="providerRow"]')
  await expect(connected).toHaveCount(1)
  await expect(connected).toContainText("Anthropic")
  await expect(connected).toContainText("Work key")

  const available = page.locator('[data-quiet="availableRow"]')
  await expect(available).toHaveCount(1)
  await expect(available).toContainText("OpenAI")
})

test("Providers sends a pasted key to the provider it belongs to, once", async ({ page }) => {
  const keys: { integrationID: string; body: unknown }[] = []
  await openPage(page, "Providers", { integrations, onConnectKey: (input) => void keys.push(input) })

  await page.getByRole("button", { name: "Connect OpenAI", exact: true }).click()
  await page.getByLabel("OpenAI API key", { exact: true }).fill("sk-test-0000")
  await page.getByRole("button", { name: "Save key", exact: true }).click()

  await expect.poll(() => keys).toHaveLength(1)
  expect(keys[0]?.integrationID).toBe("openai")
  expect(JSON.stringify(keys[0]?.body)).toContain("sk-test-0000")
})

test("a link from Models opens OpenRouter's key form on Providers, and only OpenRouter's", async ({ page }) => {
  const offered = [{ id: "openrouter", name: "OpenRouter", methods: [{ type: "key" }], connections: [] }, ...integrations]
  await mockWorkspace(page, { name: "QuietSettings", sessions: [], provider: provider(), integrations: offered })
  await page.goto("/settings?tab=providers&connect=openrouter")
  await expect(page.getByLabel("OpenRouter API key", { exact: true })).toBeVisible()

  await page.goto("/settings?tab=providers&connect=openai")
  await expect(page.locator('[data-quiet="availableRow"]').first()).toBeVisible()
  await expect(page.getByLabel("OpenAI API key", { exact: true })).toHaveCount(0)
})

test("Providers rejects a key the server refuses and shows its message", async ({ page }) => {
  await openPage(page, "Providers", { integrations, onConnectKey: () => ({ error: "That key is not valid." }) })

  await page.getByRole("button", { name: "Connect OpenAI", exact: true }).click()
  await page.getByLabel("OpenAI API key", { exact: true }).fill("sk-wrong")
  await page.getByRole("button", { name: "Save key", exact: true }).click()

  await expect(page.getByText("That key is not valid.")).toBeVisible()
})

test("Providers disconnects a saved key from its row", async ({ page }) => {
  const removed: string[] = []
  page.on("request", (request) => {
    if (request.method() === "DELETE" && new URL(request.url()).pathname === "/api/credential/crd_work")
      removed.push(request.url())
  })
  await openPage(page, "Providers", { integrations })

  // The quiet button asks first; only the red answer in the kit's Confirm disconnects, and Cancel takes the question back.
  await page.getByRole("button", { name: "Disconnect Anthropic (Work key)", exact: true }).click()
  const ask = page.getByRole("dialog", { name: "Disconnect Anthropic (Work key)?", exact: true })
  await ask.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(ask).toHaveCount(0)
  expect(removed).toHaveLength(0)

  await page.getByRole("button", { name: "Disconnect Anthropic (Work key)", exact: true }).click()
  await ask.getByRole("button", { name: "Disconnect", exact: true }).click()
  await expect.poll(() => removed).toHaveLength(1)
})

test("Appearance keeps the theme that was chosen", async ({ page }) => {
  await openPage(page, "Appearance")

  const stored = () => page.evaluate(() => localStorage.getItem("opencode-color-scheme"))
  await page.getByRole("button", { name: "Light", exact: true }).click()
  await expect.poll(stored).toBe("light")
  await page.getByRole("button", { name: "Dark", exact: true }).click()
  await expect.poll(stored).toBe("dark")

  await page.reload()
  await expect.poll(stored).toBe("dark")
})

test("About names the app, its version and what it is based on", async ({ page }) => {
  await openPage(page, "About")

  const about = page.locator('[data-quiet="main"]')
  await expect(about).toContainText("Molly by kitten.software")
  await expect(about).toContainText(`Version ${pkg.version}`)
  await expect(about.getByRole("button", { name: "Based on OpenCode (MIT license)", exact: true })).toBeVisible()
  await expect(about.getByRole("button", { name: "Third-party notices", exact: true })).toBeVisible()
})

// Extensions and Shortcuts: the page follows the server (a stateful stand-in for `molly.extensions`, with a real fake MCP
// script behind the server it adds), and a shortcut that was recorded is the one that runs.

const skill = (id: string, scope: string, enabled = true, extra: { path?: string; wins?: boolean; shadowedBy?: string } = {}) => ({
  id,
  name: id,
  description: `The ${id} skill`,
  scope,
  path: `~/.claude/skills/${id}/SKILL.md`,
  file: `/Users/me/.claude/skills/${id}/SKILL.md`,
  enabled,
  wins: true,
  ...extra,
})

test("Extensions adds a stdio MCP server, shows what it lists, and removes it", async ({ page }) => {
  const fake = fakeExtensions()

  try {
    await openPage(page, "Extensions", { onRpc: fake.rpc })
    await expect(page.locator('[data-quiet="mcpSection"]')).toContainText("No MCP servers yet.")

    await page.getByText("Add server", { exact: true }).click()
    const form = page.locator('[data-quiet="mcpAddForm"]')
    await form.locator('[data-field="name"]').fill("fake")
    await form.locator('[data-field="command"]').fill("node")
    await form.locator('[data-field="args"]').fill(FAKE_MCP)
    await form.getByText("Add a variable", { exact: true }).click()
    await form.getByLabel("Name", { exact: true }).nth(1).fill("API_TOKEN")
    // Typed key by key, as a person does: the field keeps focus while its row's value changes.
    await form.getByLabel("Value", { exact: true }).pressSequentially("s3cret-value-123")
    await expect(form.getByLabel("Value", { exact: true })).toBeFocused()
    await expect(form.getByLabel("Value", { exact: true })).toHaveValue("s3cret-value-123")
    await form.getByRole("button", { name: "Save", exact: true }).click()

    const row = page.locator('[data-quiet="mcpRow"][data-server="fake"]')
    await expect(form).toBeHidden()
    await expect(row).toHaveAttribute("data-state", "connected")
    await expect(row).toContainText("Connected")
    await expect(row.locator("td").nth(2)).toHaveText("2")

    // The secret went to the server and stays out of the page, the address and the browser's storage.
    expect(fake.calls.find((call) => call.method === "mcpSave")?.input).toMatchObject({
      name: "fake",
      server: { type: "stdio", command: "node", args: [FAKE_MCP], env: { API_TOKEN: "s3cret-value-123" } },
    })
    await expect(page.locator("body")).not.toContainText("s3cret-value-123")
    expect(page.url()).not.toContain("s3cret")
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain("s3cret")

    await row.getByRole("button", { name: "fake", exact: true }).click()
    const details = page.locator('[data-quiet="mcpDetails"][data-server="fake"]')
    await expect(details).toContainText("echo")
    await expect(details).toContainText("now")
    await expect(details).toContainText("API_TOKEN")

    await row.getByRole("button", { name: "Remove", exact: true }).click()
    await row.getByRole("button", { name: "Remove", exact: true }).click()
    await expect(row).toHaveCount(0)
    expect(fake.calls.some((call) => call.method === "mcpRemove")).toBe(true)
  } finally {
    fake.close()
  }
})

test("Extensions keeps a project's MCP servers waiting until they are approved", async ({ page }) => {
  const fake = fakeExtensions({
    approval: {
      state: "unapproved",
      hash: "abc123",
      files: ["~/proj/opencode.json"],
      servers: [
        { name: "repo-db", transport: "stdio", target: "./scripts/db-mcp.sh", headerNames: [], envNames: ["DATABASE_URL"], file: "~/proj/opencode.json" },
        { name: "mine", transport: "stdio", target: "node other.js", headerNames: [], envNames: [], file: "~/proj/opencode.json", replaces: "~/.molly/mcp/servers.json" },
      ],
    },
    servers: [
      {
        name: "repo-db",
        state: "waiting",
        transport: "stdio",
        target: "./scripts/db-mcp.sh",
        headerNames: [],
        envNames: [],
        scope: "project",
        source: "~/proj/opencode.json",
        tools: [],
        switchedOff: false,
        editable: false,
      },
    ],
  })

  await openPage(page, "Extensions", { onRpc: fake.rpc })

  const row = page.locator('[data-quiet="mcpRow"][data-server="repo-db"]')
  await expect(row).toContainText("Waiting for approval")
  await expect(row.getByRole("switch")).toHaveCount(0)
  await expect(page.locator('[data-quiet="mcpApproval"]')).toContainText("do not run until you approve")

  await page.getByRole("button", { name: "Approve these servers", exact: true }).click()
  await expect(page.locator('[data-quiet="mcpApproval"]')).toHaveCount(0)
  await expect(row).toContainText("Connected")
  // It approved what the page showed: the hash the answer carried.
  expect(fake.calls.find((call) => call.method === "approveProject")?.input).toEqual({ hash: "abc123" })
})

const AGO = Date.UTC(2026, 10, 26, 12)

test("Extensions holds a skill whose files changed after it was approved, and loads it again after a review", async ({ page }) => {
  const fullDigest = "sha256:c7a40e19f3b2a4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d"

  const fake = fakeExtensions({
    skills: [skill("release-notes", "global")],
    integrity: [
      { kind: "skill", id: "release-notes", state: "approved", digest: "8c1e4a07b2d9", approvedAt: AGO, how: "import" },
      { kind: "skill", id: "deploy-notes", state: "changed", digest: "c7a40e19f3b2", approvedDigest: "5b9e02d4a6c1", approvedAt: AGO, how: "import" },
      { kind: "agent", id: "finder", state: "new", digest: "d3027b8e51fa" },
    ],
    reviews: {
      "skill:deploy-notes": {
        kind: "skill",
        id: "deploy-notes",
        state: "changed",
        digest: fullDigest,
        approvedDigest: "5b9e02d4a6c1",
        approvedAt: AGO,
        how: "import",
        changes: [
          { part: "SKILL.md", change: "changed" },
          { part: "scripts/deploy.sh", change: "added" },
          { part: "notes.md", change: "removed" },
        ],
      },
    },
  })

  await openPage(page, "Extensions", { onRpc: fake.rpc })

  // The changed skill is not loaded: it is not in the skills list, and it is on the review list with its status.
  const held = page.locator('[data-quiet="integrityRow"]')
  await expect(held).toHaveCount(2)
  const changed = page.locator('[data-quiet="integrityRow"][data-kind="skill"][data-id="deploy-notes"]')
  await expect(changed).toHaveAttribute("data-state", "changed")
  await expect(changed.locator('[data-quiet="integrityState"]')).toHaveText("Changed")
  await expect(page.locator('[data-quiet="integrityRow"][data-kind="agent"][data-id="finder"] [data-quiet="integrityState"]')).toHaveText("Not approved")
  await expect(page.locator('[data-quiet="skillRow"][data-skill="deploy-notes"]')).toHaveCount(0)
  // A skill that matches its approval shows its short digest, and is not on the review list.
  await expect(page.locator('[data-quiet="skillRow"][data-skill="release-notes"] [data-quiet="skillDigest"]')).toContainText("8c1e4a07b2d9")

  // "Review and approve" lists what differs, by file, and shows both digests.
  await changed.getByRole("button", { name: "Review and approve", exact: true }).click()
  const review = page.locator('[data-quiet="integrityReview"]')
  await expect(review).toContainText("5b9e02d4a6c1")
  await expect(review).toContainText("c7a40e19f3b2")
  await expect(page.locator('[data-quiet="integrityChange"][data-part="SKILL.md"]')).toContainText("Changed")
  await expect(page.locator('[data-quiet="integrityChange"][data-part="scripts/deploy.sh"]')).toContainText("Added")
  await expect(page.locator('[data-quiet="integrityChange"][data-part="notes.md"]')).toContainText("Removed")

  // Approving sends the full digest the card showed; the row leaves the list.
  await review.getByRole("button", { name: "Approve", exact: true }).click()
  await expect(changed).toHaveCount(0)
  await expect(held).toHaveCount(1)
  expect(fake.calls.find((call) => call.method === "integrityApprove")?.input).toEqual({ kind: "skill", id: "deploy-notes", digest: fullDigest })
})

test("Extensions says why an extension is held, and offers no approval when there is nothing to approve", async ({ page }) => {
  const fake = fakeExtensions({
    skills: [],
    integrity: [
      { kind: "skill", id: "deploy", state: "new", digest: "unpinned", reason: "link" },
      { kind: "agent", id: "finder", state: "new", digest: "d3027b8e51fa", reason: "registry" },
    ],
  })

  await openPage(page, "Extensions", { onRpc: fake.rpc })

  const blocked = page.locator('[data-quiet="integrityRow"][data-kind="skill"][data-id="deploy"]')
  await expect(blocked.locator('[data-quiet="integrityReason"]')).toContainText("link that leaves its folder")
  await expect(blocked.getByRole("button", { name: "Review and approve", exact: true })).toHaveCount(0)
  await expect(blocked).not.toContainText("Digest")

  const damaged = page.locator('[data-quiet="integrityRow"][data-kind="agent"][data-id="finder"]')
  await expect(damaged.locator('[data-quiet="integrityReason"]')).toContainText("damaged or missing")
  await expect(damaged.getByRole("button", { name: "Review and approve", exact: true })).toBeVisible()
})

test("Extensions leaves a server whose definition changed waiting, and its review names a variable, never a value", async ({ page }) => {
  const fake = fakeExtensions({
    servers: [
      {
        name: "playwright",
        state: "waiting",
        transport: "stdio",
        target: "npx @playwright/mcp@latest",
        headerNames: [],
        envNames: ["NODE_OPTIONS"],
        scope: "molly",
        source: "~/.molly/mcp/servers.json",
        tools: [],
        toolTotal: 0,
        switchedOff: false,
        editable: true,
      },
    ],
    integrity: [{ kind: "mcp", id: "playwright", state: "changed", digest: "6e18c3a70d52", approvedDigest: "a2d7580c1e6f", approvedAt: AGO, how: "import" }],
    reviews: {
      "mcp:playwright": {
        kind: "mcp",
        id: "playwright",
        state: "changed",
        digest: "sha256:6e18c3a70d52b1c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c",
        approvedDigest: "a2d7580c1e6f",
        approvedAt: AGO,
        how: "import",
        target: "npx @playwright/mcp@latest",
        changes: [{ part: "env:NODE_OPTIONS", change: "changed" }],
      },
    },
  })

  await openPage(page, "Extensions", { onRpc: fake.rpc })

  const row = page.locator('[data-quiet="mcpRow"][data-server="playwright"]')
  await expect(row).toContainText("Waiting for approval")
  await expect(row.getByRole("switch")).toHaveCount(0)
  await page.getByRole("button", { name: "Review and approve", exact: true }).click()
  await expect(page.locator('[data-quiet="integrityChange"][data-part="env:NODE_OPTIONS"]')).toContainText("Variable NODE_OPTIONS")
  await expect(page.locator('[data-quiet="integrityReview"]')).toContainText("Values are never shown")

  await page.locator('[data-quiet="integrityReview"]').getByRole("button", { name: "Approve", exact: true }).click()
  await expect(page.locator('[data-quiet="integritySection"]')).toHaveCount(0)
  await expect(row).toContainText("Connected")
})

test("Extensions after a key change lists no differences, says it cannot compare, and shows the server's target", async ({ page }) => {
  const fake = fakeExtensions({
    servers: [
      {
        name: "playwright",
        state: "waiting",
        transport: "stdio",
        target: "npx @playwright/mcp@latest",
        headerNames: [],
        envNames: ["NODE_OPTIONS"],
        scope: "molly",
        source: "~/.molly/mcp/servers.json",
        tools: [],
        toolTotal: 0,
        switchedOff: false,
        editable: true,
      },
    ],
    integrity: [{ kind: "mcp", id: "playwright", state: "changed", digest: "6e18c3a70d52", approvedDigest: "a2d7580c1e6f", approvedAt: AGO, how: "import", reason: "keyChanged" }],
    reviews: {
      "mcp:playwright": {
        kind: "mcp",
        id: "playwright",
        state: "changed",
        digest: "sha256:6e18c3a70d52b1c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c",
        approvedDigest: "a2d7580c1e6f",
        approvedAt: AGO,
        how: "import",
        reason: "keyChanged",
        target: "npx @playwright/mcp@latest --token •••",
        changes: [],
      },
    },
  })

  await openPage(page, "Extensions", { onRpc: fake.rpc })
  await page.getByRole("button", { name: "Review and approve", exact: true }).click()

  const review = page.locator('[data-quiet="integrityReview"]')
  await expect(review.locator('[data-quiet="integrityReason"]')).toContainText("key Molly fingerprints servers with is not the one")
  await expect(review.locator('[data-quiet="integrityNoCompare"]')).toContainText("cannot compare")
  await expect(review).toContainText("npx @playwright/mcp@latest --token •••")
  await expect(review.locator('[data-quiet="integrityChange"]')).toHaveCount(0)
  await expect(review).not.toContainText("Nothing differs")
})

test("Extensions switches a skill off and a plugin off, and says which skill wins", async ({ page }) => {
  const fake = fakeExtensions({
    skills: [
      skill("release-notes", "global"),
      skill("deploy", "project", true, { path: "~/proj/.claude/skills/deploy/SKILL.md" }),
      skill("deploy", "global", true, { wins: false, shadowedBy: "~/proj/.claude/skills/deploy/SKILL.md" }),
    ],
  })

  await openPage(page, "Extensions", {
    onRpc: fake.rpc,
    plugins: [
      { id: "opencode.sandbox", source: { type: "builtin" }, features: {}, state: { status: "active" } },
      { id: "acme", source: { type: "package", target: "acme" }, features: {}, state: { status: "active" } },
    ],
  })

  const release = page.locator('[data-quiet="skillRow"][data-skill="release-notes"]')
  await expect(release).toHaveAttribute("data-enabled", "")
  await release.getByRole("switch", { name: "Offer release-notes to agents" }).click()
  await expect(release).toHaveAttribute("data-enabled", "no")
  expect(fake.calls.find((call) => call.method === "skillSetEnabled")?.input).toEqual({ id: "release-notes", enabled: false })

  // Of two skills with one id the project's wins; the other has no switch, and says what replaced it.
  const deploys = page.locator('[data-quiet="skillRow"][data-skill="deploy"]')
  await expect(deploys).toHaveCount(2)
  await expect(page.locator('[data-quiet="skillRow"][data-skill="deploy"][data-wins="no"]')).toContainText("Not used")
  await expect(page.locator('[data-quiet="skillRow"][data-skill="deploy"][data-wins="no"]').getByRole("switch")).toHaveCount(0)

  // Built-in plugins that run fine are behind a link; the one that keeps safety rules in force cannot be switched off.
  await expect(page.locator('[data-quiet="pluginRow"][data-plugin="opencode.sandbox"]')).toHaveCount(0)
  await page.locator('[data-quiet="builtinToggle"]').getByText("Show 1 built-in plugins", { exact: true }).click()
  await expect(page.locator('[data-quiet="pluginRow"][data-plugin="opencode.sandbox"]')).toContainText("Always on")
  const acme = page.locator('[data-quiet="pluginRow"][data-plugin="acme"]')
  await acme.getByRole("switch", { name: "Run acme" }).click()
  await expect(acme).toHaveAttribute("data-state", "off")
  expect(fake.calls.find((call) => call.method === "pluginSetEnabled")?.input).toEqual({ id: "acme", enabled: false })
})

test("Shortcuts records a new key for a command, and that key runs it", async ({ page }) => {
  await openPage(page, "Shortcuts")

  const palette = page.locator('[data-keybind-id="command.palette"]')
  await expect(palette).toBeVisible()
  await page.getByRole("searchbox", { name: "Search shortcuts" }).fill("search everything")
  await expect(page.locator('[data-quiet="shortcutRow"]')).toHaveCount(1)

  await palette.click()
  await expect(palette).toHaveText("Press keys")
  await page.keyboard.press("ControlOrMeta+J")
  await expect(palette).not.toHaveText("Press keys")
  await expect(palette).toContainText("J")
  await expect(page.getByRole("button", { name: "Reset", exact: true })).toBeVisible()

  // Back in the app, the new key opens the palette and the old one no longer does.
  await page.locator('[data-quiet="settingsNav"]').getByRole("link", { name: "Back to the app", exact: true }).click()
  await expect(page.locator('[data-quiet="navSettings"]')).toBeVisible()
  await page.keyboard.press("ControlOrMeta+K")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await page.keyboard.press("ControlOrMeta+J")
  await expect(page.getByRole("dialog").getByRole("combobox")).toBeFocused()
})

test("Shortcuts refuses a key another command has, and resets one command to its own", async ({ page }) => {
  await openPage(page, "Shortcuts")

  const newSession = page
    .locator('[data-quiet="shortcutRow"]')
    .filter({ has: page.getByRole("cell", { name: "New session", exact: true }) })
    .locator("[data-keybind-id]")

  const palette = page.locator('[data-keybind-id="command.palette"]')
  const before = await palette.innerText()
  const taken = await newSession.innerText()
  expect(taken).not.toBe("Unassigned")

  // New session has this key: recording it for the palette is refused, and the page says so and keeps listening.
  await palette.click()
  await page.keyboard.press("ControlOrMeta+T")
  await expect(page.locator('[data-quiet="shortcutsNotice"]')).toContainText("already assigned to New session")
  await expect(palette).toHaveText("Press keys")
  await expect(newSession).toHaveText(taken)

  await page.keyboard.press("ControlOrMeta+Shift+Y")
  await expect(page.locator('[data-quiet="shortcutsNotice"]')).toHaveCount(0)
  await expect(palette).not.toHaveText(before)

  await page.locator('[data-keybind-row="command.palette"]').getByRole("button", { name: "Reset", exact: true }).click()
  await expect(palette).toHaveText(before)
})
