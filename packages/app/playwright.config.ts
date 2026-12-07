import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { defineConfig, devices } from "@playwright/test"

const port = Number(process.env.PLAYWRIGHT_PORT ?? 3000)

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${port}`

const url = new URL(baseURL)

if (url.protocol !== "http:") throw new Error("E2E fixtures require an http:// app URL")

const built = !!process.env.CI || process.env.PLAYWRIGHT_BUILD === "1"

// Production connects to its own origin, so fixture URLs must match the static server.
if (built) {
  process.env.PLAYWRIGHT_SERVER_HOST = url.hostname
  process.env.PLAYWRIGHT_SERVER_PORT = url.port || "80"
}

const serverHost = process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"

const serverPort = process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"

const command = built
  ? `bun run build && bun e2e/utils/serve.ts --host 127.0.0.1 --port ${port}`
  : `bun run dev -- --host 127.0.0.1 --port ${port} --strictPort`

// PLAYWRIGHT_CHANNEL=chrome runs the machine's Chrome. Chrome starts helpers that outlive it and keep Playwright's pipes
// to its output, so a worker never exits (see `e2e/utils/quiet-chrome.sh`); the browser starts through that script when
// the Chrome is found (PLAYWRIGHT_CHROME_PATH names it when it is somewhere else).
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined

const chromePath =
  channel === "chrome"
    ? [
        process.env.PLAYWRIGHT_CHROME_PATH,
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/opt/google/chrome/chrome",
      ].find((candidate) => candidate && existsSync(candidate))
    : undefined

const quietChrome = chromePath && process.platform !== "win32" ? fileURLToPath(new URL("./e2e/utils/quiet-chrome.sh", import.meta.url)) : undefined

if (quietChrome && chromePath) process.env.QUIET_CHROME_BIN = chromePath

const workers = Number(process.env.PLAYWRIGHT_WORKERS ?? (process.env.CI ? 5 : 0)) || undefined

export default defineConfig({
  testDir: "./e2e",
  // Each has its own config and script: test:service-worker and test:stability.
  testIgnore: ["service-worker/**", "stability/**"],
  outputDir: "./e2e/test-results",
  // CI keeps these defaults. A hurried local run can shorten them (PLAYWRIGHT_TIMEOUT, PLAYWRIGHT_EXPECT_TIMEOUT).
  timeout: Number(process.env.PLAYWRIGHT_TIMEOUT) || 60_000,
  expect: {
    timeout: Number(process.env.PLAYWRIGHT_EXPECT_TIMEOUT) || 10_000,
  },
  fullyParallel: process.env.PLAYWRIGHT_FULLY_PARALLEL === "1",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers,
  reporter: [["html", { outputFolder: "e2e/playwright-report", open: "never" }], ["line"]],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command,
        url: baseURL,
        reuseExistingServer: !built,
        timeout: 120_000,
        env: {
          VITE_OPENCODE_TEST_FIXTURES: "1",
          VITE_OPENCODE_SERVER_HOST: serverHost,
          VITE_OPENCODE_SERVER_PORT: serverPort,
        },
      },
  use: {
    baseURL,
    trace: "on-first-retry",
    // PLAYWRIGHT_CHANNEL=chrome runs the machine's Chrome instead of the downloaded Chromium.
    channel: quietChrome ? undefined : channel,
    launchOptions: quietChrome ? { executablePath: quietChrome } : undefined,
    screenshot: "only-on-failure",
    // CI retries failures, so the retry records the video; local runs have no retries.
    // PLAYWRIGHT_VIDEO=off skips it, for a machine without Playwright's ffmpeg (the system Chrome needs no download).
    video: process.env.PLAYWRIGHT_VIDEO === "off" ? "off" : process.env.CI ? "on-first-retry" : "retain-on-failure",
    // The PWA worker precaches the whole build in every test; e2e/service-worker covers it.
    serviceWorkers: "block",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
})
