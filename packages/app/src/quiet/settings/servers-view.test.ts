import { describe, expect, test } from "bun:test"
import type { PluginServer } from "@/runtime/plugin/servers"
import type { SettingsServerAvailability } from "@/settings/servers/machine"
import { ServerConnection } from "@/runtime/server/registry"
import { indicatorState, serverActions, serverPageGate, serverStatus } from "./servers-view"

const connection: ServerConnection.Any = { type: "http", http: { url: "http://build.example:4096" } }

// SAFETY: `serverStatus` reads only the entry's `state` and, for a label, its name; the plugin's other hooks are not called.
const entry = (state: "stopped" | "failed") =>
  ({ key: "ssh:1", plugin: "ssh", entry: { id: "1", name: "build", state } }) as PluginServer

const status = (availability: SettingsServerAvailability, source?: PluginServer) => serverStatus({ availability, source })

describe("serverStatus", () => {
  test("a healthy server is connected and says its version", () => {
    expect(status({ status: "ready", connection, health: { type: "healthy", version: "0.4.0" } })).toEqual({
      state: "connected",
      version: "0.4.0",
    })
  })

  test("a server without a first answer is connecting", () => {
    expect(status({ status: "ready", connection, health: undefined })).toEqual({ state: "connecting" })
    expect(status({ status: "starting" })).toEqual({ state: "connecting" })
  })

  test("a server that rejects our credentials needs sign-in", () => {
    expect(status({ status: "unauthorized", connection })).toEqual({ state: "signIn" })
  })

  test("an old or new server is incompatible", () => {
    expect(status({ status: "unreachable", reason: "incompatible" })).toEqual({ state: "incompatible" })
  })

  test("an HTTP server that does not answer failed", () => {
    expect(status({ status: "unreachable", reason: "offline", connection })).toEqual({ state: "failed" })
  })

  test("a contributed server failed only when its plugin says so", () => {
    expect(status({ status: "unreachable", reason: "stopped" }, entry("stopped"))).toEqual({ state: "disconnected" })
    expect(status({ status: "unreachable", reason: "offline" }, entry("failed"))).toEqual({ state: "failed" })
  })
})

describe("serverActions", () => {
  test("a connected server can only be removed", () => {
    expect(serverActions({ state: "connected", http: true, removable: true })).toEqual(["remove"])
  })

  test("this computer is never removed", () => {
    expect(serverActions({ state: "connected", http: false, removable: false })).toEqual([])
  })

  test("a server that does not answer can be retried", () => {
    expect(serverActions({ state: "failed", http: true, removable: true })).toEqual(["retry", "remove"])
    expect(serverActions({ state: "incompatible", http: false, removable: false })).toEqual(["retry"])
  })

  test("only an HTTP server signs in by hand", () => {
    expect(serverActions({ state: "signIn", http: true, removable: true })).toEqual(["signIn", "remove"])
    expect(serverActions({ state: "signIn", http: false, removable: false })).toEqual([])
  })
})

describe("serverPageGate", () => {
  test("a reachable server opens its page, before the first health check too", () => {
    expect(serverPageGate({ availability: { status: "ready", connection, health: undefined } })).toEqual({
      type: "ready",
      connection,
    })
  })

  test("a server on its way, or none listed yet, waits", () => {
    expect(serverPageGate({ availability: { status: "starting" } })).toEqual({ type: "connecting" })
    expect(serverPageGate(undefined)).toEqual({ type: "connecting" })
  })

  test("any other server says where it stands", () => {
    expect(serverPageGate({ availability: { status: "unauthorized", connection } })).toEqual({
      type: "unavailable",
      status: { state: "signIn" },
    })
    expect(serverPageGate({ availability: { status: "unreachable", reason: "offline", connection } })).toEqual({
      type: "unavailable",
      status: { state: "failed" },
    })
  })
})

describe("indicatorState", () => {
  test("a sign-in outranks an attempt, and an attempt outranks the last health check", () => {
    expect(indicatorState({ auth: true, connecting: true })).toBe("signIn")
    expect(indicatorState({ connecting: true, health: { healthy: true } })).toBe("connecting")
    expect(indicatorState({ health: { healthy: false, checking: true } })).toBe("connecting")
  })

  test("otherwise the last health check speaks, and without one the server is not connected", () => {
    expect(indicatorState({ health: { healthy: true } })).toBe("connected")
    expect(indicatorState({ health: { healthy: false } })).toBe("failed")
    expect(indicatorState({ health: { healthy: false, incompatible: true } })).toBe("incompatible")
    expect(indicatorState({})).toBe("disconnected")
  })
})
