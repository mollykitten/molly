import { expect, test, type Page } from "@playwright/test"
import { REMOTE_SERVER, SERVER, project, seed, session, sessionHref } from "../utils/app"
import { mockServers, type MockServerConfig } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

// Several servers in molly's Quiet shell: both servers' sessions are listed, a remote session opens on its own server,
// and a server that rejects the app gets a notice with a way to sign in again.

const directoryA = "C:/server-a"

const directoryB = "/home/server-b"

const sessionA = session({ id: "ses_server_a", directory: directoryA, title: "Local server session" })

const sessionB = session({ id: "ses_server_b", directory: directoryB, title: "Remote server session" })

function config(name: string, directory: string, sessions: ReturnType<typeof session>[]): Omit<MockServerConfig, "server" | "events"> {
  const id = name.toLowerCase().replace(" ", "-")

  return {
    directory,
    project: project({ id: `proj_${id}`, directory, name }),
    provider: {
      all: [{ id, name: `${name} Provider`, models: { [id]: { id, name: `${name} Model` } } }],
      connected: [id],
      default: { providerID: id, modelID: id },
    },
    sessions,
    pageMessages: () => ({ items: [] }),
    strictDirectory: true,
  }
}

async function setup(page: Page, remote: Partial<MockServerConfig> = {}) {
  await mockServers(page, {
    [SERVER]: config("Server A", directoryA, [sessionA]),
    [REMOTE_SERVER]: { ...config("Server B", directoryB, [sessionB]), ...remote },
  })
  await seed(page, { servers: [REMOTE_SERVER], usedProjects: { local: ["proj_server-a"] }, tabs: [] })
}

test("Home lists the sessions of both servers", async ({ page }) => {
  await setup(page)
  await page.goto("/")

  const recent = page.locator('[data-quiet="recent"]').getByRole("link")
  await expect(recent).toHaveCount(2)
  await expect(recent.filter({ hasText: sessionA.title })).toHaveCount(1)
  await expect(recent.filter({ hasText: sessionB.title })).toHaveCount(1)
})

test("a remote session opens on its own server", async ({ page }) => {
  await setup(page)
  await page.goto("/")
  await page.locator('[data-quiet="recent"]').getByRole("link", { name: sessionB.title, exact: true }).click()

  await expect(page).toHaveURL(sessionHref(sessionB.id, REMOTE_SERVER))
  await expectSessionTitle(page, sessionB.title)
})

test("a server that signed the app out asks to sign in again, then opens", async ({ page }) => {
  // The saved password is stale; the server's pairing link signs the app in again at the same address.
  await setup(page, { password: "session-token", pairing: { code: "one-time-code", token: "session-token" } })
  await seed(page, {
    storage: {
      "opencode.global.dat:server": { list: [{ type: "http", http: { url: REMOTE_SERVER, password: "old-password" } }] },
    },
  })
  await page.goto(sessionHref(sessionB.id, REMOTE_SERVER))

  await expect(page.getByText("Sign in to continue", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Sign in", exact: true }).click()

  const editor = page.getByRole("dialog", { name: "Edit server" })
  await editor.getByLabel("Pairing link", { exact: true }).fill(`${REMOTE_SERVER}/auth/connect/one-time-code`)
  await editor.getByRole("button", { name: "Save", exact: true }).click()

  await expect(editor).toHaveCount(0)
  await expectSessionTitle(page, sessionB.title)
  await expect(page.getByText("Sign in to continue", { exact: true })).toHaveCount(0)
})
