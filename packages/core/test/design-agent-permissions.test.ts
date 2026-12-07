import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { DesignAgent } from "@molly/plugin-design/agent"
import { FileMutation } from "@opencode/core/file-mutation"
import { FileWrite } from "@opencode/core/file-write"
import { Config } from "@opencode/core/config"
import { Flag } from "@opencode/core/flag"
import { Formatter } from "@opencode/core/formatter"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Location } from "@opencode/core/location"
import { FileAccess } from "@opencode/core/file-access"
import { Permission } from "@opencode/core/permission"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { Tool } from "@opencode/core/tool"
import { WriteTool } from "@opencode/core/tool/plugin/write"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { location } from "./fixture/location"
import { withTempDir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { toolIdentity, executeTool, registerToolPlugin } from "./lib/tool"

/**
 * The `design` agent may write only under its canvas folders. This runs the real write tool and file-access resolution
 * against the agent's real rules, as the config plugin leaves them (a global `allow *` appended, then hardened), and
 * lets a write through only when the policy says `allow`.
 */
const global: DesignAgent.Rule[] = [{ action: "*", resource: "*", effect: "allow" }]
const hardened = DesignAgent.harden({
  role: DesignAgent.permissions,
  current: [...DesignAgent.permissions, ...global],
  global,
}).permissions
const policy = Permission.Policy.fromRules(hardened as unknown as Permission.Rule[])
const effectOf = (action: string, resource: string) => Permission.Policy.evaluate(policy, action, resource).effect

const writeToolNode = makeLocationNode({
  name: "test/design-write-tool-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(WriteTool.Plugin)),
  deps: [Tool.node, FileWrite.node, Config.node, Flag.node],
})

const sessionID = Session.ID.make("ses_design_agent_test")

const withWrite = <A, E, R>(directory: string, asked: string[], body: (registry: Tool.Interface) => Effect.Effect<A, E, R>) => {
  const permission = permissionLayer({
    assert: (input) => {
      asked.push(`${input.action} ${input.resources.join(",")}`)
      const verdict = Permission.Policy.evaluateAll(policy, input.action, input.resources)
      return verdict === "allow"
        ? Effect.void
        : Effect.fail(new Permission.BlockedError({ rules: [], permission: input.action, resources: input.resources }))
    },
  })
  const active = Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(directory) })))
  return Effect.gen(function* () {
    return yield* body(yield* Tool.Service)
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([Tool.node, FileAccess.node, FileMutation.node, writeToolNode]), [
        Location.node.replace(active),
        Formatter.node.replace(Layer.mock(Formatter.Service, { file: () => Effect.succeed(false) })),
        Permission.node.replace(permission),
        Config.node.replace(Config.testLayer()),
      ]),
    ),
  )
}

const write = (file: string) => ({
  sessionID,
  ...toolIdentity,
  call: { type: "tool-call" as const, id: `call-${file}`, name: "write", input: { path: file, content: "<x-dc></x-dc>" } },
})

const exists = (file: string) =>
  Effect.promise(() =>
    fs.access(file).then(
      () => true,
      () => false,
    ),
  )

const it = testEffect(Layer.succeed(Flag.Overrides, undefined))

describe("design agent permissions", () => {
  it.live("writes inside the canvas folders and nowhere else", () =>
    withTempDir((tmp) => {
      const asked: string[] = []
      return withWrite(tmp.path, asked, (registry) =>
        Effect.gen(function* () {
          for (const file of [".molly/design/Main.dc.html", "design/Hero.dc.html"]) {
            expect(yield* executeTool(registry, write(file))).toMatchObject({ status: "completed" })
            expect(yield* exists(path.join(tmp.path, file))).toBe(true)
          }
          // A folder that merely has the name deeper in the tree, a source file, a dotfile and a path above the project.
          for (const file of ["src/design/x.ts", "README.md", ".molly/other/x.txt", "../design-agent-escape.txt"]) {
            const settled = yield* executeTool(registry, write(file))
            expect(settled.status).not.toBe("completed")
          }
          expect(yield* exists(path.join(tmp.path, "src", "design", "x.ts"))).toBe(false)
          expect(yield* exists(path.join(tmp.path, "README.md"))).toBe(false)
          expect(yield* exists(path.join(tmp.path, "..", "design-agent-escape.txt"))).toBe(false)
          // The first thing asked about the path above the project is the directory itself.
          expect(asked.some((line) => line.startsWith("external_directory "))).toBe(true)
        }),
      )
    }),
  )

  it.live("has no shell and no helpers, whatever the global rules allow", () =>
    Effect.sync(() => {
      expect(effectOf("shell", "rm -rf /")).toBe("deny")
      expect(effectOf("shell", "ls")).toBe("deny")
      expect(effectOf("subagent", "scout")).toBe("deny")
      expect(effectOf("webfetch", "https://example.com")).toBe("deny")
      expect(Permission.Policy.isActionDenied(policy, "shell")).toBe(true)
      expect(effectOf("read", "src/index.ts")).toBe("allow")
      expect(effectOf("skill", "molly-design")).toBe("allow")
      expect(effectOf("design_init", "*")).toBe("allow")
      expect(effectOf("edit", ".molly/design/canvas.json")).toBe("allow")
      // design_export's default file, so a design agent can look at its own work without a prompt.
      expect(effectOf("design_export", "*")).toBe("allow")
      expect(effectOf("edit", ".molly/design/.state/exports/Main.png")).toBe("allow")
      expect(effectOf("edit", "src/design/x.ts")).toBe("deny")
    }),
  )
})
