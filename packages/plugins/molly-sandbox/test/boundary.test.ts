import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  BOUNDARY_ENV,
  boundaryProfile,
  boundaryUnset,
  isServerPort,
  harnessPaths,
  scrubBoundaryEnv,
  serverPorts,
  SERVER_PORTS_KEY,
  wrapCommand,
} from "../src/boundary.js"
import { buildProfile, denyPortLines } from "../src/profile.js"

describe("environment", () => {
  test("scrubBoundaryEnv drops the server credential and nothing else, without touching the input", () => {
    const input = { PATH: "/bin", OPENCODE_PASSWORD: "a", OPENCODE_SERVER_PASSWORD: "b", OPENCODE_SERVER_USERNAME: "c", OPENCODE_TERMINAL: "1" }
    const output = scrubBoundaryEnv(input)
    expect(output).toEqual({ PATH: "/bin", OPENCODE_TERMINAL: "1" })
    expect(input.OPENCODE_PASSWORD).toBe("a")
  })

  test("boundaryUnset names exactly the credential variables, as undefined", () => {
    expect(Object.keys(boundaryUnset()).sort()).toEqual([...BOUNDARY_ENV].sort())
    expect(Object.values(boundaryUnset()).every((value) => value === undefined)).toBe(true)
  })
})

describe("ports", () => {
  test("the published key is the one the server writes", () => {
    // packages/cli/src/server-process.ts spells the same key, because it does not import this package.
    expect(SERVER_PORTS_KEY).toBe(Symbol.for("molly.boundary.serverPorts"))
  })

  test("only the registration files of live servers close a port, whatever the channel", () => {
    const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-boundary-")))
    try {
      const state = path.join(home, ".local", "state", "molly")
      mkdirSync(state, { recursive: true })
      // A pid that cannot belong to a live process: past the largest pid macOS and Linux hand out.
      const dead = 2 ** 22 + 12345
      writeFileSync(path.join(state, "service.json"), JSON.stringify({ url: "http://127.0.0.1:41001", pid: process.pid }))
      writeFileSync(path.join(state, "service-local.json"), JSON.stringify({ url: "http://[::1]:41002", pid: process.pid }))
      writeFileSync(path.join(state, "service-stale.json"), JSON.stringify({ url: "http://127.0.0.1:41004", pid: dead }))
      writeFileSync(path.join(state, "service-nopid.json"), JSON.stringify({ url: "http://127.0.0.1:41005" }))
      writeFileSync(path.join(state, "service-broken.json"), "not json")
      writeFileSync(path.join(state, "other.json"), JSON.stringify({ url: "http://127.0.0.1:41003", pid: process.pid }))
      const input = { env: { OPENCODE_DIR_NAME: "molly" }, home }
      const ports = serverPorts(input)
      expect(ports).toEqual(expect.arrayContaining([41001, 41002]))
      for (const open of [41003, 41004, 41005, 0xc0de, 0xc0df, 0x0c0c]) expect(ports, String(open)).not.toContain(open)
      expect(isServerPort(41001, input)).toBe(true)
      expect(isServerPort(41004, input)).toBe(false)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

describe("profile", () => {
  test("denyPortLines closes a port on any host, once, and ignores nonsense", () => {
    expect(denyPortLines([49375, 49375, 0, -1, 70000, 1.5, 3084])).toEqual([
      '(deny network-outbound (remote tcp "*:3084"))',
      '(deny network-outbound (remote tcp "*:49375"))',
    ])
  })

  test("a shell profile closes the ports even when the network is on", () => {
    const profile = buildProfile({ writable: [], denyRead: [], denyWrite: [], network: true, denyPorts: [49375] })
    expect(profile).toContain('(deny network-outbound (remote tcp "*:49375"))')
    expect(profile).not.toContain("(deny network*)")
  })

  test("the MCP profile hides and protects the harness and closes the ports, and nothing more", () => {
    const profile = boundaryProfile({ denyRead: ["/h/state"], ports: [49375] })
    expect(profile.split("\n").filter((line) => line && !line.startsWith(";"))).toEqual([
      "(version 1)",
      "(allow default)",
      '(deny file-read* (subpath "/h/state"))',
      '(deny file-write* (subpath "/h/state"))',
      '(deny network-outbound (remote tcp "*:49375"))',
    ])
  })

  test("wrapCommand runs the command under sandbox-exec on macOS and leaves it alone elsewhere", () => {
    const input = { denyRead: [], ports: [49375] }
    const mac = wrapCommand("npx", ["-y", "server"], { ...input, platform: "darwin" })
    expect(mac).toMatchObject({ command: "/usr/bin/sandbox-exec", wrapped: true })
    expect(mac.args.slice(0, 1)).toEqual(["-p"])
    expect(mac.args.slice(2)).toEqual(["npx", "-y", "server"])
    expect(wrapCommand("npx", ["-y", "server"], { ...input, platform: "linux" })).toEqual({
      command: "npx",
      args: ["-y", "server"],
      wrapped: false,
    })
  })
})

describe("harness paths", () => {
  test("the state directory, which holds the registration, is hidden wherever XDG points it", () => {
    const paths = harnessPaths({ env: { XDG_STATE_HOME: "/iso/state", OPENCODE_DIR_NAME: "molly" }, home: "/home/u", data: "/home/u/.molly" })
    expect(paths).toEqual(expect.arrayContaining(["/iso/state/molly", "/iso/state/opencode", "/home/u/.molly"]))
  })
})
