import { afterEach, expect, test } from "bun:test"
import { ServerPorts } from "@opencode/core/server-ports"

const KEY = Symbol.for("molly.boundary.serverPorts")
const publish = (...ports: number[]) => ((globalThis as Record<symbol, unknown>)[KEY] = new Set(ports))
afterEach(() => void delete (globalThis as Record<symbol, unknown>)[KEY])

const refused = (url: string) => {
  try {
    ServerPorts.assertNotServer(new URL(url))
    return false
  } catch {
    return true
  }
}

test("any host on the server's port is refused, in every spelling of loopback", () => {
  publish(47123)
  for (const url of [
    "http://127.0.0.1:47123/api/info",
    "http://localhost:47123/",
    "http://[::1]:47123/",
    "http://0.0.0.0:47123/",
    "http://127.1:47123/",
    "http://2130706433:47123/",
    "http://0x7f000001:47123/",
    "http://[::ffff:127.0.0.1]:47123/",
    "https://example.com:47123/",
    "http://machine.local:47123/",
  ])
    expect(refused(url), url).toBe(true)
})

test("other ports, including a dev server's, are not", () => {
  publish(47123)
  for (const url of ["http://127.0.0.1:47124/", "http://localhost:3000/", "https://example.com/", "http://example.com/"])
    expect(refused(url), url).toBe(false)
})

test("a port that nothing published and nothing registered is open", () => {
  expect(refused("http://127.0.0.1:47123/")).toBe(false)
})

test("a URL without a port is judged by its scheme's default", () => {
  publish(443)
  expect(refused("https://example.com/")).toBe(true)
  expect(refused("http://example.com/")).toBe(false)
})

test("the registration files are read at most every few seconds, and a stopped server's port opens after that", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } = await import("node:fs")
  const os = await import("node:os")
  const path = await import("node:path")
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "oc-ports-")))
  const saved = { state: process.env.XDG_STATE_HOME, dir: process.env.OPENCODE_DIR_NAME }
  process.env.XDG_STATE_HOME = root
  delete process.env.OPENCODE_DIR_NAME
  const file = path.join(root, "opencode", "service-local.json")
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ url: "http://127.0.0.1:47555", pid: process.pid }))
  try {
    ServerPorts.resetCache()
    expect(refused("http://127.0.0.1:47555/")).toBe(true)
    rmSync(file)
    // Within the cache window the answer does not change: the directory is not read again.
    expect(refused("http://127.0.0.1:47555/")).toBe(true)
    ServerPorts.resetCache()
    expect(refused("http://127.0.0.1:47555/")).toBe(false)
  } finally {
    if (saved.state === undefined) delete process.env.XDG_STATE_HOME
    else process.env.XDG_STATE_HOME = saved.state
    if (saved.dir !== undefined) process.env.OPENCODE_DIR_NAME = saved.dir
    ServerPorts.resetCache()
    rmSync(root, { recursive: true, force: true })
  }
})
