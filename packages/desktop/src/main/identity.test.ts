import { expect, test } from "bun:test"
import path from "node:path"
import { isCollidingDevShortcut, resolveIdentity } from "./identity"
import { MOLLY_IDENTITY, mollyServiceEnv, withServicePort } from "../shared/molly-identity"

test.each([
  {
    channel: "dev",
    packaged: true,
    appName: "Molly Dev",
    appID: "ai.molly.desktop.dev",
    appUserModelID: "ai.molly.desktop.dev",
  },
  {
    channel: "beta",
    packaged: true,
    appName: "Molly Beta",
    appID: "ai.molly.desktop.beta",
    appUserModelID: "ai.molly.desktop.beta",
  },
  {
    channel: "prod",
    packaged: true,
    appName: "Molly",
    appID: "ai.molly.desktop",
    appUserModelID: "ai.molly.desktop",
  },
  {
    channel: "local",
    packaged: false,
    appName: "Molly Dev",
    appID: "ai.molly.desktop.dev",
    appUserModelID: "ai.molly.desktop.local",
  },
  {
    channel: "dev",
    packaged: false,
    appName: "Molly Dev",
    appID: "ai.molly.desktop.dev",
    appUserModelID: "ai.molly.desktop.local",
  },
] as const)(
  "identity for $channel (packaged=$packaged) isolates unpackaged AUMID from installed channels",
  ({ channel, packaged, appName, appID, appUserModelID }) => {
    expect(resolveIdentity(channel, packaged)).toEqual({ appName, appID, appUserModelID })
  },
)

const installedExe = "C:\\Users\\user\\AppData\\Local\\Programs\\ai.molly.desktop.dev\\Molly Dev.exe"

const devElectron = "D:\\repo\\node_modules\\electron\\dist\\electron.exe"

test.each([
  {
    name: "unpackaged Electron.lnk claiming the installed dev AUMID",
    shortcut: { appUserModelId: "ai.molly.desktop.dev", target: devElectron },
    expected: true,
  },
  {
    name: "case-insensitive AUMID match",
    shortcut: { appUserModelId: "AI.Molly.Desktop.Dev", target: devElectron },
    expected: true,
  },
  {
    name: "unpackaged Electron.lnk with the isolated local AUMID",
    shortcut: { appUserModelId: "ai.molly.desktop.local", target: devElectron },
    expected: false,
  },
  {
    name: "unrelated app shortcut",
    shortcut: { appUserModelId: "com.example.other", target: devElectron },
    expected: false,
  },
  {
    name: "shortcut without an AUMID",
    shortcut: { target: devElectron },
    expected: false,
  },
  {
    name: "shortcut targeting the installed executable itself",
    shortcut: { appUserModelId: "ai.molly.desktop.dev", target: installedExe.toLowerCase() },
    expected: false,
  },
])("isCollidingDevShortcut returns $expected for $name", ({ shortcut, expected }) => {
  expect(isCollidingDevShortcut(shortcut, "ai.molly.desktop.dev", installedExe)).toBe(expected)
})

test("molly never claims an OpenCode bundle id, user data directory or protocol", () => {
  for (const channel of ["local", "dev", "beta", "prod"] as const) {
    expect(resolveIdentity(channel, true).appID.startsWith("ai.opencode")).toBe(false)
    expect(resolveIdentity(channel, false).appID.startsWith("ai.opencode")).toBe(false)
  }

  expect(MOLLY_IDENTITY.scheme).not.toBe("opencode")
  expect(MOLLY_IDENTITY.autoUpdate).toBe(false)
})

test("the packaged server's directories all sit inside the app's own user data", () => {
  const userData = "/Users/me/Library/Application Support/ai.molly.desktop"
  const env = mollyServiceEnv(userData, path.join)

  for (const key of ["XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"] as const)
    expect(env[key].startsWith(`${userData}/`)).toBe(true)

  expect(new Set([env.XDG_DATA_HOME, env.XDG_CONFIG_HOME, env.XDG_CACHE_HOME, env.XDG_STATE_HOME]).size).toBe(4)
  expect(env.OPENCODE_DISABLE_AUTOUPDATE).toBe("1")
})

test("the managed service never shares OpenCode's port, and a user's port or a broken file is left alone", () => {
  expect([49374, 49375]).not.toContain(MOLLY_IDENTITY.servicePort)
  expect(MOLLY_IDENTITY.servicePort).toBeLessThan(49152)
  expect(JSON.parse(withServicePort(undefined, 47474)!)).toEqual({ port: 47474 })
  expect(JSON.parse(withServicePort('{"hostname":"127.0.0.1"}', 47474)!)).toEqual({ hostname: "127.0.0.1", port: 47474 })
  expect(withServicePort('{"port":5000}', 47474)).toBeUndefined()
  expect(withServicePort("not json", 47474)).toBeUndefined()
  expect(withServicePort("[1]", 47474)).toBeUndefined()
})
