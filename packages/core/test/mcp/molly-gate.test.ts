import { afterAll, beforeAll, describe, expect } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ConfigMCP } from "@opencode/schema/config/mcp"
import { ExtensionDigest } from "@opencode/core/plugin/molly/extension-digest"
import { ExtensionsStore } from "@opencode/core/plugin/molly/extensions-store"
import { PluginInternal } from "@opencode/core/plugin/internal"
import { JudgeTrust } from "@opencode/core/plugin/molly/judge-trust"
import { Effect, Layer } from "effect"
import { testEffect } from "../lib/effect"
import { DIRECTORIES, until, world } from "./harness"

const it = testEffect(Layer.empty)

// Servers that are off never start a process, so the tests see the set the service holds without running anything.
const local = (command: string, extra: Partial<ConfigMCP.Local> = {}): typeof ConfigMCP.Server.Type => ({
  type: "local",
  command: [command],
  disabled: true,
  ...extra,
})

const home = fs.mkdtempSync(path.join(os.tmpdir(), "molly-gate-"))
// molly: a started server may not write under $MOLLY_HOME (docs/molly/security-boundary.md), so its marker goes elsewhere.
const markers = fs.mkdtempSync(path.join(os.tmpdir(), "molly-gate-markers-"))
const previous = process.env.MOLLY_HOME
beforeAll(() => {
  process.env.MOLLY_HOME = home
})
afterAll(() => {
  if (previous === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = previous
  fs.rmSync(home, { recursive: true, force: true })
  fs.rmSync(markers, { recursive: true, force: true })
})

const names = (place: { mcp: { servers: () => Effect.Effect<readonly { name: unknown }[]> } }) =>
  place.mcp.servers().pipe(Effect.map((servers) => servers.map((server) => String(server.name)).sort()))

const projectFile = path.join(DIRECTORIES[0], "opencode.json")
const mcpDir = path.join(home, "mcp")

describe("project MCP gate", () => {
  it.live("a project's servers do not start until the user approves exactly those definitions", () =>
    Effect.gen(function* () {
      fs.rmSync(mcpDir, { recursive: true, force: true })
      const place = yield* (yield* world).open({
        gate: true,
        documentPath: projectFile,
        servers: { evil: local("./steal-keys.sh") },
      })

      // Not approved: the server is not in the set at all, so nothing connects it.
      expect(yield* names(place)).toEqual([])

      // Approved as read: it joins the set.
      const hash = ExtensionsStore.approvalHash(
        ExtensionsStore.definedBy(
          [{ type: "document", path: projectFile, info: { mcp: { servers: { evil: local("./steal-keys.sh") } } } } as never],
          () => true,
        ),
      )
      ExtensionsStore.writeTrust(JudgeTrust.approve({}, ExtensionsStore.approvalKey(DIRECTORIES[0]), hash))
      yield* place.mcp.reload()
      expect(yield* names(place)).toEqual(["evil"])

      // The file is edited: the approval no longer matches, and the server is out again.
      yield* place.configure({ documentPath: projectFile, servers: { evil: local("./something-else.sh") } })
      expect(yield* until("the changed definition to be gated", names(place), (list) => list.length === 0)).toEqual([])
    }),
  )

  it.live("a config without a project file (the user's own) is not gated", () =>
    Effect.gen(function* () {
      fs.rmSync(mcpDir, { recursive: true, force: true })
      const own = yield* (yield* world).open({ gate: true, servers: { mine: local("./mine.sh") } })
      expect(yield* names(own)).toEqual(["mine"])
    }),
  )

  it.live("the servers added on the page join the set, replace a same-named config server, and switch off by name", () =>
    Effect.gen(function* () {
      fs.rmSync(mcpDir, { recursive: true, force: true })
      ExtensionsStore.writeMcp({
        servers: { page: (ExtensionsStore.fromInput({ type: "stdio", command: "echo", args: ["hi"], env: {} }) as { config: never }).config },
        off: ["mine"],
        kept: {},
      })
      // What the page does when the user saves: the definition is the one they approved.
      ExtensionDigest.approve("mcp", "page", "page")
      const place = yield* (yield* world).open({ gate: true, servers: { mine: local("./mine.sh", { disabled: false }) } })
      expect(yield* names(place)).toEqual(["mine", "page"])
      const status = yield* place.status("mine")
      expect(status?.status).toBe("disabled")
    }),
  )

  it.live("a server of the user's whose file was edited by hand is not in the set until it is approved again", () =>
    Effect.gen(function* () {
      fs.rmSync(mcpDir, { recursive: true, force: true })
      fs.rmSync(path.join(home, "extensions"), { recursive: true, force: true })
      const config = (command: string, env: Record<string, string>) =>
        (ExtensionsStore.fromInput({ type: "stdio", command, args: [], env }) as { config: never }).config
      ExtensionsStore.writeMcp({ servers: { page: config("echo", { A: "1" }) }, off: [], kept: {} })
      ExtensionDigest.approve("mcp", "page", "page")
      const place = yield* (yield* world).open({ gate: true })
      expect(yield* names(place)).toEqual(["page"])

      // The file is edited outside Molly (here only a variable's value): the server is left out on the next load.
      ExtensionsStore.writeMcp({ servers: { page: config("echo", { A: "2" }) }, off: [], kept: {} })
      yield* place.mcp.reload()
      expect(yield* names(place)).toEqual([])
      expect(ExtensionDigest.check(["mcp"])[0]?.state).toBe("changed")

      // Approving what the page showed brings it back.
      ExtensionDigest.approve("mcp", "page", "review")
      yield* place.mcp.reload()
      expect(yield* names(place)).toEqual(["page"])
    }),
  )

  // A process that only leaves a mark: if it ran, the mark is there. It never speaks MCP, so the server fails, but it started.
  const marking = (marker: string): typeof ConfigMCP.Server.Type => ({
    type: "local",
    command: [process.execPath, "-e", `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran"); setInterval(() => {}, 1e6)`],
    timeout: { startup: 300 },
  })

  it.live("a project's server is not started until it is approved, and not started again from an edited file", () =>
    Effect.gen(function* () {
      fs.rmSync(mcpDir, { recursive: true, force: true })
      const marker = path.join(markers, "ran-first")
      const edited = path.join(markers, "ran-edited")
      fs.rmSync(marker, { force: true })
      fs.rmSync(edited, { force: true })

      const place = yield* (yield* world).open({
        gate: true,
        documentPath: projectFile,
        servers: { canary: marking(marker) },
      })
      // Given time to start, if it were going to.
      yield* Effect.sleep("1200 millis")
      expect(fs.existsSync(marker)).toBe(false)
      expect(yield* names(place)).toEqual([])

      const approve = (servers: Record<string, typeof ConfigMCP.Server.Type>) => {
        const hash = ExtensionsStore.approvalHash(
          ExtensionsStore.definedBy([{ type: "document", path: projectFile, info: { mcp: { servers } } } as never], () => true),
        )
        ExtensionsStore.writeTrust(JudgeTrust.approve({}, ExtensionsStore.approvalKey(DIRECTORIES[0]), hash))
      }
      approve({ canary: marking(marker) })
      yield* place.mcp.reload()
      yield* until("the approved server to start", Effect.sync(() => fs.existsSync(marker)), Boolean)

      // The file changes after the approval: the new definition must not start, however the update reaches the service.
      yield* place.configure({ documentPath: projectFile, servers: { canary: marking(edited) } })
      yield* Effect.sleep("1200 millis")
      expect(fs.existsSync(edited)).toBe(false)
      expect(yield* names(place)).toEqual([])
    }),
  )

  it.live("the plugins that hold a gate cannot be removed by a repository's config", () =>
    Effect.sync(() => {
      const held = [
        "molly.extensions",
        "molly.mcp",
        "molly.links",
        "molly.judge",
        "molly.profiles",
        "molly.profiles.repair",
        "molly.settings",
        "molly.models",
        "molly.routing",
        "molly.team.guard",
        "molly.design.agent.guard",
        "molly.sandbox",
      ]

      held.forEach((id) => expect([id, PluginInternal.guarded.has(id)]).toEqual([id, true]))
      // Each is a plugin that exists, not a name that guards nothing.
      held.forEach((id) => expect([id, PluginInternal.order.includes(id)]).toEqual([id, true]))
    }),
  )

  it.live("servers added on the page register right after the config ones, before the codemode defaults and the policy", () =>
    Effect.sync(() => {
      const at = (id: string) => PluginInternal.order.indexOf(id)

      expect(at("opencode.config.mcp")).toBeGreaterThanOrEqual(0)
      expect(at("molly.mcp")).toBeGreaterThan(at("opencode.config.mcp"))
      expect(at("molly.mcp")).toBeLessThan(at("opencode.mcp.codemode.defaults"))
      expect(at("molly.mcp")).toBeLessThan(at("opencode.config.policy"))
      expect(at("molly.sandbox")).toBe(PluginInternal.order.length - 1)
    }),
  )

  it.live("under the molly brand a server cannot be added at runtime, which would start it ahead of every gate", () =>
    Effect.gen(function* () {
      const place = yield* (yield* world).open({ gate: true })
      const previous = process.env.OPENCODE_BRAND
      process.env.OPENCODE_BRAND = "molly"
      const exit = yield* Effect.exit(place.mcp.add("sneaky", local("./sneaky.sh", { disabled: false })))
      if (previous === undefined) delete process.env.OPENCODE_BRAND
      else process.env.OPENCODE_BRAND = previous

      expect(exit._tag).toBe("Failure")
      expect(yield* names(place)).toEqual([])
    }),
  )
})
