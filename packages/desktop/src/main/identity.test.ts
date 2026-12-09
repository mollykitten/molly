import { expect, test } from "bun:test"
import path from "node:path"
import { isCollidingDevShortcut, resolveIdentity } from "./identity"
import { dropHostSession, isHostSessionVariable, MOLLY_IDENTITY, mollyConfigDir, mollyServiceEnv, serverDirectoryName } from "../shared/molly-identity"

test.each([
  {
    channel: "dev",
    packaged: true,
    appName: "Molly Dev",
    appID: "software.kitten.molly.dev",
    appUserModelID: "software.kitten.molly.dev",
  },
  {
    channel: "beta",
    packaged: true,
    appName: "Molly Beta",
    appID: "software.kitten.molly.beta",
    appUserModelID: "software.kitten.molly.beta",
  },
  {
    channel: "prod",
    packaged: true,
    appName: "Molly",
    appID: "software.kitten.molly",
    appUserModelID: "software.kitten.molly",
  },
  {
    channel: "local",
    packaged: false,
    appName: "Molly Dev",
    appID: "software.kitten.molly.dev",
    appUserModelID: "software.kitten.molly.local",
  },
  {
    channel: "dev",
    packaged: false,
    appName: "Molly Dev",
    appID: "software.kitten.molly.dev",
    appUserModelID: "software.kitten.molly.local",
  },
] as const)(
  "identity for $channel (packaged=$packaged) isolates unpackaged AUMID from installed channels",
  ({ channel, packaged, appName, appID, appUserModelID }) => {
    expect(resolveIdentity(channel, packaged)).toEqual({ appName, appID, appUserModelID })
  },
)

const installedExe = "C:\\Users\\user\\AppData\\Local\\Programs\\software.kitten.molly.dev\\Molly Dev.exe"

const devElectron = "D:\\repo\\node_modules\\electron\\dist\\electron.exe"

test.each([
  {
    name: "unpackaged Electron.lnk claiming the installed dev AUMID",
    shortcut: { appUserModelId: "software.kitten.molly.dev", target: devElectron },
    expected: true,
  },
  {
    name: "case-insensitive AUMID match",
    shortcut: { appUserModelId: "Software.Kitten.Molly.Dev", target: devElectron },
    expected: true,
  },
  {
    name: "unpackaged Electron.lnk with the isolated local AUMID",
    shortcut: { appUserModelId: "software.kitten.molly.local", target: devElectron },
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
    shortcut: { appUserModelId: "software.kitten.molly.dev", target: installedExe.toLowerCase() },
    expected: false,
  },
])("isCollidingDevShortcut returns $expected for $name", ({ shortcut, expected }) => {
  expect(isCollidingDevShortcut(shortcut, "software.kitten.molly.dev", installedExe)).toBe(expected)
})

test("molly never claims an OpenCode bundle id, user data directory or protocol", () => {
  for (const channel of ["local", "dev", "beta", "prod"] as const) {
    expect(resolveIdentity(channel, true).appID.startsWith("ai.opencode")).toBe(false)
    expect(resolveIdentity(channel, false).appID.startsWith("ai.opencode")).toBe(false)
  }

  expect(MOLLY_IDENTITY.scheme).not.toBe("opencode")
  // The update feed is Molly's own releases, never upstream's.
  expect(MOLLY_IDENTITY.updateFeed).toEqual({ provider: "github", owner: "mollykitten", repo: "molly" })
})

test("the packaged server gets its own directory name and leaves the user's XDG variables alone", () => {
  const env: Record<string, string> = mollyServiceEnv()

  expect(env.OPENCODE_DIR_NAME).toBe("molly")
  expect(env.OPENCODE_DISABLE_AUTOUPDATE).toBe("1")
  expect(env.OPENCODE_DISABLE_FREE_MODELS).toBe("1")
  expect(env.OPENCODE_BRAND).toBe("molly")
  expect(Object.keys(env).filter((key) => key.startsWith("XDG_"))).toEqual([])
})

test("the config directory follows the user's XDG_CONFIG_HOME, as the server's does", () => {
  expect(mollyConfigDir({}, "/Users/me", path.join)).toBe("/Users/me/.config/molly")
  expect(mollyConfigDir({ XDG_CONFIG_HOME: "/custom" }, "/Users/me", path.join)).toBe("/custom/molly")
  expect(mollyConfigDir({ XDG_CONFIG_HOME: "" }, "/Users/me", path.join)).toBe("/Users/me/.config/molly")
})

test("the managed service never shares OpenCode's port", () => {
  expect([49374, 49375]).not.toContain(MOLLY_IDENTITY.servicePort)
  expect(MOLLY_IDENTITY.servicePort).toBeLessThan(49152)
})

test("the server's directory name is a plain name or opencode, the same rule as the server's", () => {
  expect(serverDirectoryName({})).toBe("opencode")
  expect(serverDirectoryName({ OPENCODE_DIR_NAME: "molly" })).toBe("molly")

  for (const value of ["", "..", ".", "../x", "a/b", ".hidden"]) expect(serverDirectoryName({ OPENCODE_DIR_NAME: value })).toBe("opencode")
})

test("the service does not inherit the Claude Code or Claude Desktop session Molly was started from", () => {
  const env = {
    PATH: "/usr/bin",
    HOME: "/Users/me",
    CLAUDE_CONFIG_DIR: "/Users/me/.claude-work",
    CLAUDE_CODE_SESSION_ID: "s",
    CLAUDE_CODE_MESSAGING_TOKEN: "t",
    CLAUDE_CODE_ENTRYPOINT: "claude-desktop",
    CLAUDE_AGENT_SDK_VERSION: "0.3.0",
    CLAUDE_PID: "1",
    CLAUDE_EFFORT: "max",
    CLAUDE_PREVIEW_PORT: "3000",
    CLAUDECODE: "1",
    CLAUDE_CODE_USE_BEDROCK: "1",
    ANTHROPIC_BASE_URL: "https://gateway.example",
    ANTHROPIC_API_KEY: "sk",
  } satisfies Record<string, string | undefined>

  expect(dropHostSession(env).toSorted()).toEqual([
    "CLAUDECODE",
    "CLAUDE_AGENT_SDK_VERSION",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_MESSAGING_TOKEN",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_EFFORT",
    "CLAUDE_PID",
    "CLAUDE_PREVIEW_PORT",
  ])
  // what the user set for their own tools, and the settings the server warns about, are left to the server
  expect(Object.keys(env).toSorted()).toEqual(["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CONFIG_DIR", "HOME", "PATH"])
  expect(isHostSessionVariable("CLAUDE_CODE_SIMPLE")).toBe(true)
  expect(isHostSessionVariable("CLAUDE_CONFIGURATION")).toBe(false)
})
