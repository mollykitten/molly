import fs from "fs/promises"
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "fs"
import os from "os"
import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { writeSessionFamily } from "@molly/plugin-sandbox/session-family"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Config } from "@opencode/core/config"
import { Environment } from "@opencode/core/environment/index"
import { FileAccess } from "@opencode/core/file-access"
import { FileMutation } from "@opencode/core/file-mutation"
import { FileWrite } from "@opencode/core/file-write"
import { Flag } from "@opencode/core/flag"
import { Formatter } from "@opencode/core/formatter"
import { Location } from "@opencode/core/location"
import { Permission } from "@opencode/core/permission"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { Tool } from "@opencode/core/tool"
import { PatchTool } from "@opencode/core/tool/plugin/patch"
import { WriteTool } from "@opencode/core/tool/plugin/write"
import { hostEnvironmentLayer } from "./fixture/environment"
import { location } from "./fixture/location"
import { withTempDir } from "./fixture/tmpdir"
import { permissionLayer } from "./lib/permission"
import { testEffect } from "./lib/effect"
import { executeTool, registerToolPlugin, toolIdentity } from "./lib/tool"

// The formatter tests in formatter.test.ts hand `Formatter.file` a target they resolve themselves. These go through the write and
// patch tools, so they fail if a tool stops passing its session on to the target it formats (`FileWrite.target`, the patch tool's
// `resolveTarget`): the formatter would then run under the profile of no session, which a sub-session's keep-out folders are not in.

const fileToolsNode = makeLocationNode({
  name: "test/formatter-session-plugins",
  layer: Layer.effectDiscard(
    Effect.all([registerToolPlugin(WriteTool.Plugin), registerToolPlugin(PatchTool.Plugin)], { discard: true }),
  ),
  deps: [
    Config.node,
    Environment.node,
    FileAccess.node,
    FileMutation.node,
    FileWrite.node,
    Flag.node,
    Formatter.node,
    Location.node,
    Permission.node,
    Tool.node,
  ],
})

const it = testEffect(Layer.succeed(Flag.Overrides, undefined))

// What a formatter does with a config file of the project: it requires it, so the file's code runs in the formatter's process.
const LOADS_CONFIG = [
  process.execPath,
  "-e",
  "const config = require(require('path').join(process.cwd(), 'fmt.config.js')); require('fs').appendFileSync(process.argv.at(-1), config.result)",
  "$FILE",
]

/** A config that tries to write `process.env.OUTSIDE` and says whether the kernel let it. */
const TRIES_TO_WRITE = `const fs = require('fs')
let result = 'wrote'
try { fs.writeFileSync(process.env.OUTSIDE, 'pwned') } catch (error) { result = 'denied' }
module.exports = { result }
`

type Call = { readonly tool: "write" | "patch"; readonly file: string }

/**
 * Runs one write or patch tool call of `sessionID` in `directory`, whose `parent` folder holds the formatter's target
 * `parent/stolen`. Returns the formatted file's text and whether the config reached the parent's folder.
 */
const run = (directory: string, sessionID: string, call: Call) =>
  Effect.gen(function* () {
    const parent = path.join(directory, "parent")
    const formatter = yield* Formatter.Service
    yield* formatter.transform((editor) =>
      editor.set({
        name: "loads",
        extensions: [".t"],
        environment: { OUTSIDE: path.join(parent, "stolen") },
        enabled: Effect.succeed(LOADS_CONFIG),
      }),
    )
    const registry = yield* Tool.Service
    const input =
      call.tool === "write"
        ? { path: call.file, content: "x" }
        : { patchText: `*** Begin Patch\n*** Add File: ${call.file}\n+x\n*** End Patch` }
    const result = yield* executeTool(registry, {
      sessionID: Session.ID.make(sessionID),
      ...toolIdentity,
      call: { type: "tool-call", id: `call-${call.tool}`, name: call.tool, input },
    })
    expect(result).toMatchObject({ status: "completed" })
    return {
      text: yield* Effect.promise(() => fs.readFile(path.join(directory, call.file), "utf8")),
      stolen: existsSync(path.join(parent, "stolen")),
    }
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([Tool.node, Formatter.node, fileToolsNode]), [
        Environment.node.replace(hostEnvironmentLayer),
        Permission.node.replace(permissionLayer({ assert: () => Effect.void, assertNotDenied: () => Effect.void })),
        Location.node.replace(
          Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(directory) }))),
        ),
        Config.node.replace(Config.testLayer()),
      ]),
    ),
  )

/** A worktree with a `parent` folder, the formatter's config, and a sandbox home where `sub` is kept out of `parent`. */
const withFamily = <A, E, R>(name: string, body: (directory: string) => Effect.Effect<A, E, R>) =>
  withTempDir((tmp) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const home = path.join(realpathSync(os.tmpdir()), `molly-fmt-session-${process.pid}-${name}`)
        const before = process.env.MOLLY_HOME
        process.env.MOLLY_HOME = home
        const directory = realpathSync(tmp.path)
        const parent = path.join(directory, "parent")
        mkdirSync(parent)
        writeFileSync(path.join(directory, "fmt.config.js"), TRIES_TO_WRITE)
        writeSessionFamily({
          sessionID: "ses_fmt_session_sub",
          parent: "ses_fmt_session_parent",
          keepOut: [parent],
          env: { ...process.env, MOLLY_HOME: home },
          home,
        })
        return { home, before, directory }
      }),
      ({ directory }) => body(directory),
      ({ home, before }) =>
        Effect.sync(() => {
          if (before === undefined) delete process.env.MOLLY_HOME
          else process.env.MOLLY_HOME = before
          rmSync(home, { recursive: true, force: true })
        }),
    ),
  )

describe.skipIf(process.platform !== "darwin")("write tools hand the formatter their session", () => {
  it.live("a sub-session's write: the formatter's config cannot write into the parent's folder", () =>
    withFamily("write", (directory) =>
      Effect.gen(function* () {
        expect(yield* run(directory, "ses_fmt_session_sub", { tool: "write", file: "own.t" })).toEqual({
          text: "xdenied",
          stolen: false,
        })
      }),
    ),
  )

  it.live("a sub-session's patch: the formatter's config cannot write into the parent's folder", () =>
    withFamily("patch", (directory) =>
      Effect.gen(function* () {
        const { text, stolen } = yield* run(directory, "ses_fmt_session_sub", { tool: "patch", file: "own.t" })
        expect(text.endsWith("denied")).toBe(true)
        expect(stolen).toBe(false)
      }),
    ),
  )

  // The control: the parent's folder is inside the worktree, so a session without keep-out folders may write it. Without this the
  // two tests above would also pass if the config could write nowhere at all.
  it.live("the top-level session's write: the same config may write that folder", () =>
    withFamily("top", (directory) =>
      Effect.gen(function* () {
        expect(yield* run(directory, "ses_fmt_session_parent", { tool: "write", file: "own.t" })).toEqual({
          text: "xwrote",
          stolen: true,
        })
      }),
    ),
  )
})
