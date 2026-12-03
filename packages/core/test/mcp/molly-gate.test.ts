import { afterAll, beforeAll, describe, expect } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ConfigMCP } from "@opencode/schema/config/mcp"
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
const previous = process.env.MOLLY_HOME
beforeAll(() => {
  process.env.MOLLY_HOME = home
})
afterAll(() => {
  if (previous === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = previous
  fs.rmSync(home, { recursive: true, force: true })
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
      })
      const place = yield* (yield* world).open({ gate: true, servers: { mine: local("./mine.sh", { disabled: false }) } })
      expect(yield* names(place)).toEqual(["mine", "page"])
      const status = yield* place.status("mine")
      expect(status?.status).toBe("disabled")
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
      const marker = path.join(home, "ran-first")
      const edited = path.join(home, "ran-edited")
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

  it.live("a project that removes the plugin behind the page cannot: it is one of the guarded ones", () =>
    Effect.sync(() => {
      expect(PluginInternal.guarded.has("molly.extensions")).toBe(true)
      expect(PluginInternal.guarded.has("molly.sandbox")).toBe(true)
    }),
  )
})
