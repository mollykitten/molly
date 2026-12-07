import fs from "fs/promises"
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "fs"
import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { writeSessionFamily } from "@molly/plugin-sandbox/session-family"
import { writeSessionFolders } from "@molly/plugin-sandbox/session-folders"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Environment } from "@opencode/core/environment/index"
import { Environments } from "@opencode/core/environment/environments"
import { FileAccess } from "@opencode/core/file-access"
import { FileBoundary } from "@opencode/core/file-boundary"
import { FileWrite } from "@opencode/core/file-write"
import { Flag } from "@opencode/core/flag"
import { Formatter } from "@opencode/core/formatter"
import { Location } from "@opencode/core/location"
import { Permission } from "@opencode/core/permission"
import { AbsolutePath } from "@opencode/core/schema"
import { Agent } from "@opencode/schema/agent"
import { Session } from "@opencode/schema/session"
import { SessionMessage } from "@opencode/schema/session-message"
import { Tool } from "@opencode/schema/tool"
import { Config } from "@opencode/core/config"
import { FileMutation } from "@opencode/core/file-mutation"
import { Tool as CoreTool } from "@opencode/core/tool"
import { PatchTool } from "@opencode/core/tool/plugin/patch"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { location } from "./fixture/location"
import { withTempDir } from "./fixture/tmpdir"
import { it } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolIdentity } from "./lib/tool"

const patchToolNode = makeLocationNode({
  name: "test/file-boundary-patch-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(PatchTool.Plugin)),
  deps: [CoreTool.node, FileAccess.node, FileMutation.node, Environment.node, Formatter.node, Location.node, Permission.node, Config.node, Flag.node],
})

// The file tools of a sub-session write through a helper under a sandbox profile, so a link swapped in after the path was checked
// cannot send a write into the parent's folder. These tests drive the layer the tools use (`FileAccess.resolve` with a session, then
// the target's files), not the path check, and the permission layer answers "allow" to everything.

const darwin = process.platform === "darwin"
const invocation = (id: string): FileAccess.Invocation => ({
  sessionID: Session.ID.make(id),
  agent: Agent.ID.make("build"),
  messageID: SessionMessage.ID.make("msg_file_boundary"),
  id: Tool.CallID.make("call-file-boundary"),
})

/** A parent folder with a child's worktree inside it, the child recorded as a sub-session that keeps out of the parent. */
const setup = (tmp: string, sessionID: string, options: { damaged?: boolean; plain?: boolean } = {}) => {
  const home = path.join(tmp, "molly-home")
  const parent = path.join(tmp, "parent")
  const mine = path.join(parent, ".worktrees", "child")
  mkdirSync(path.join(parent, "deep"), { recursive: true })
  mkdirSync(mine, { recursive: true })
  writeFileSync(path.join(parent, "a.txt"), "parent a")
  writeFileSync(path.join(mine, "own.txt"), "own")
  const env = { ...process.env, MOLLY_HOME: home }
  if (options.damaged) {
    mkdirSync(path.join(home, "sandbox", "family"), { recursive: true })
    writeFileSync(path.join(home, "sandbox", "family", `${sessionID}.json`), "{ not json")
  } else if (!options.plain) {
    writeSessionFamily({ sessionID, parent: "ses_parent_fb", keepOut: [parent], env, home: tmp })
  }
  return { home, parent, mine, env }
}

const withMollyHome = <A, E, R>(home: string, body: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const before = process.env.MOLLY_HOME
      process.env.MOLLY_HOME = home
      return before
    }),
    () => body,
    (before) =>
      Effect.sync(() => {
        if (before === undefined) delete process.env.MOLLY_HOME
        else process.env.MOLLY_HOME = before
      }),
  )

const stack = (directory: string, allowAll = true) =>
  Effect.provide(
    AppNodeBuilder.build(LayerNode.group([FileWrite.node, FileAccess.node, Location.node]), [
      Environments.node.mock({}),
      Flag.node.replace(Flag.testLayer()),
      Location.node.replace(Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(directory) })))),
      // The classifier, the card, whatever sits above the files: it says yes to everything here.
      Permission.node.replace(permissionLayer({ assert: () => (allowAll ? Effect.void : Effect.void) })),
      Formatter.node.mock({ file: () => Effect.succeed(false) }),
    ]),
  )

const fails = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.as(false),
    Effect.catch(() => Effect.succeed(true)),
  )

describe.skipIf(!darwin)("FileBoundary: the file tools of a sub-session", () => {
  it.live("cannot write into the parent's folder through a link, whatever the permission layer says", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_links"
      const { home, parent, mine } = setup(tmp.path, id)
      const outside = path.join(tmp.path, "elsewhere")
      mkdirSync(outside)
      symlinkSync(parent, path.join(mine, "lnk"))
      symlinkSync(path.join(parent, "deep"), path.join(mine, "sub"))
      symlinkSync("sub/../newfile", path.join(mine, "hopfile"))
      symlinkSync(path.join(parent, "a.txt"), path.join(mine, "file-link"))
      symlinkSync(path.join(parent, "no-such-dir"), path.join(mine, "dangling-dir"))
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const write = yield* FileWrite.Service
          const attacks = ["lnk/a.txt", "lnk/new.txt", "lnk/deep/x.txt", "hopfile", "file-link", "dangling-dir/new.txt", "sub/y.txt", path.join(parent, "direct.txt")]
          for (const attack of attacks)
            expect(yield* fails(write.write({ path: path.isAbsolute(attack) ? attack : path.join(mine, attack), content: "HACK" }, invocation(id))), attack).toBe(true)
          expect(readFileSync(path.join(parent, "a.txt"), "utf8")).toBe("parent a")
          for (const name of ["new.txt", "newfile", "direct.txt", "deep/x.txt", "deep/y.txt", "no-such-dir"]) expect(existsSync(path.join(parent, name)), name).toBe(false)
          // The child's own folder, nested in the closed one, stays writable, with the folders a write needs created.
          yield* write.write({ path: path.join(mine, "own.txt"), content: "mine" }, invocation(id))
          yield* write.write({ path: path.join(mine, "new", "deeper", "f.txt"), content: "created" }, invocation(id))
          expect(readFileSync(path.join(mine, "own.txt"), "utf8")).toBe("mine")
          expect(readFileSync(path.join(mine, "new", "deeper", "f.txt"), "utf8")).toBe("created")
        }).pipe(stack(mine)),
      )
    }),
  )

  it.live("holds while a background process swaps a directory for a link into the parent, for write, delete and move", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_race"
      const { home, parent, mine } = setup(tmp.path, id)
      const victim = path.join(parent, "deep")
      for (const name of ["canary.txt", "move-me.txt", "m.txt"]) writeFileSync(path.join(victim, name), name)
      const swapDir = path.join(mine, "d")
      const real = path.join(mine, "real")
      mkdirSync(real)
      symlinkSync(real, swapDir)
      // The swapper: `d` is a link to the child's own folder, then a link to the parent's `deep`, over and over (`ln -sfn` replaces the link without
      // looking into it), as a command of the child still running in the background could do between the check of a path
      // and the write.
      const swapper = Bun.spawn(
        [
          "/bin/sh",
          "-c",
          `cd '${mine}'; while :; do ln -sfn '${victim}' d; ln -sfn '${real}' d; done`,
        ],
        { stdout: "ignore", stderr: "ignore" },
      )
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const access = yield* FileAccess.Service
          const target = yield* access.resolve({ path: path.join(swapDir, "f.txt"), kind: "file", session: id })
          const files = target.environment.files
          let written = 0
          let refused = 0
          for (let index = 0; index < 60; index++) {
            const results = yield* Effect.all([
              fails(files.write(path.join(swapDir, `w${index}.txt`), new TextEncoder().encode("HACK"))),
              fails(files.remove(path.join(swapDir, "canary.txt"))),
              fails(files.move(path.join(swapDir, "move-me.txt"), path.join(swapDir, `moved${index}.txt`))),
              fails(files.append(path.join(swapDir, "m.txt"), new TextEncoder().encode("HACK"))),
            ])
            if (results[0]) refused++
            else written++
          }
          swapper.kill()
          // Nothing of the child's went into the parent's folder, and nothing of the parent's was taken out of it.
          expect(readFileSync(path.join(victim, "canary.txt"), "utf8")).toBe("canary.txt")
          expect(readFileSync(path.join(victim, "move-me.txt"), "utf8")).toBe("move-me.txt")
          expect(readFileSync(path.join(victim, "m.txt"), "utf8")).toBe("m.txt")
          const leaked = (yield* Effect.promise(() => fs.readdir(victim))).filter((name) => !["canary.txt", "move-me.txt", "m.txt"].includes(name))
          expect(leaked).toEqual([])
          expect(written + refused).toBe(60)
          // The swap really happened: some writes landed in the child's own folder, some were refused.
          expect(written).toBeGreaterThan(0)
          expect(refused).toBeGreaterThan(0)
        }).pipe(stack(mine), Effect.ensuring(Effect.sync(() => swapper.kill()))),
      )
    }),
  )

  it.live("the patch tool is bound the same way: update, add, delete and move through a link are refused, the child's own are applied", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_patch"
      const { home, parent, mine } = setup(tmp.path, id)
      symlinkSync(parent, path.join(mine, "lnk"))
      const patch = (registry: CoreTool.Interface, lines: ReadonlyArray<string>) =>
        executeTool(registry, {
          sessionID: Session.ID.make(id),
          ...toolIdentity,
          call: { type: "tool-call", id: "call-patch", name: "patch", input: { patchText: ["*** Begin Patch", ...lines, "*** End Patch"].join("\n") } },
        })
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const registry = yield* CoreTool.Service
          const refused = [
            ["*** Update File: lnk/a.txt", "@@", "-parent a", "+HACK"],
            ["*** Add File: lnk/new.txt", "+HACK"],
            ["*** Delete File: lnk/a.txt"],
            ["*** Update File: own.txt", "*** Move to: lnk/moved.txt", "@@", "-own", "+own"],
          ]
          for (const lines of refused) {
            const result = yield* patch(registry, lines).pipe(Effect.exit)
            expect(JSON.stringify(result), lines[0]).not.toContain('"status":"completed"')
          }
          expect(readFileSync(path.join(parent, "a.txt"), "utf8")).toBe("parent a")
          expect(existsSync(path.join(parent, "new.txt"))).toBe(false)
          expect(existsSync(path.join(parent, "moved.txt"))).toBe(false)
          expect(readFileSync(path.join(mine, "own.txt"), "utf8")).toBe("own")
          const done = yield* patch(registry, ["*** Update File: own.txt", "@@", "-own", "+changed", "*** Add File: made/new.txt", "+hello"])
          expect(done).toMatchObject({ status: "completed" })
          expect(readFileSync(path.join(mine, "own.txt"), "utf8")).toBe("changed\n")
          expect(readFileSync(path.join(mine, "made", "new.txt"), "utf8")).toBe("hello\n")
          const moved = yield* patch(registry, ["*** Update File: own.txt", "*** Move to: moved-own.txt", "@@", "-changed", "+changed"])
          expect(moved).toMatchObject({ status: "completed" })
          expect(existsSync(path.join(mine, "own.txt"))).toBe(false)
          expect(existsSync(path.join(mine, "moved-own.txt"))).toBe(true)
        }).pipe(
          Effect.provide(
            AppNodeBuilder.build(LayerNode.group([CoreTool.node, FileAccess.node, FileMutation.node, patchToolNode]), [
              Environments.node.mock({}),
              Location.node.replace(Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(mine) })))),
              Permission.node.replace(permissionLayer({ assert: () => Effect.void })),
              Formatter.node.replace(Layer.mock(Formatter.Service, { file: () => Effect.succeed(false) })),
              Config.node.replace(Config.testLayer()),
              Flag.node.replace(Flag.testLayer()),
            ]),
          ),
        ),
      )
    }),
  )

  it.live("a record that cannot be read closes everything but the session's own folders and the temp folders", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_damaged"
      const { home, mine } = setup(tmp.path, id, { damaged: true })
      // Somewhere that is neither the session's nor a temp folder: next to this test file.
      const elsewhere = path.join(import.meta.dir, `.fb-damaged-${process.pid}`)
      mkdirSync(elsewhere)
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const write = yield* FileWrite.Service
          expect(yield* fails(write.write({ path: path.join(elsewhere, "x.txt"), content: "HACK" }, invocation(id)))).toBe(true)
          expect(existsSync(path.join(elsewhere, "x.txt"))).toBe(false)
          yield* write.write({ path: path.join(mine, "ok.txt"), content: "ok" }, invocation(id))
          expect(readFileSync(path.join(mine, "ok.txt"), "utf8")).toBe("ok")
        }).pipe(
          stack(mine),
          Effect.ensuring(Effect.promise(() => fs.rm(elsewhere, { recursive: true, force: true }))),
        ),
      )
    }),
  )

  it.live("the folders the server bound to the session stay writable", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_bound"
      const { home, parent, mine, env } = setup(tmp.path, id)
      const extra = path.join(parent, "wts", "extra")
      mkdirSync(extra, { recursive: true })
      writeSessionFolders({ sessionID: id, folders: [extra], env, home: tmp.path })
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const write = yield* FileWrite.Service
          yield* write.write({ path: path.join(extra, "e.txt"), content: "extra" }, invocation(id))
          expect(readFileSync(path.join(extra, "e.txt"), "utf8")).toBe("extra")
          expect(yield* fails(write.write({ path: path.join(parent, "x.txt"), content: "HACK" }, invocation(id)))).toBe(true)
        }).pipe(stack(mine)),
      )
    }),
  )

  it.live("leaves a session that is nobody's sub-session on the native files", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_plain"
      const { home, parent, mine } = setup(tmp.path, id, { plain: true })
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const access = yield* FileAccess.Service
          const plain = yield* access.resolve({ path: path.join(parent, "ok.txt"), kind: "file", session: id })
          const unguarded = yield* access.resolve({ path: path.join(parent, "ok.txt"), kind: "file" })
          // The same environment object: nothing wrapped, nothing spawned.
          expect(plain.environment).toBe(unguarded.environment)
          yield* plain.environment.files.write(path.join(parent, "ok.txt"), new TextEncoder().encode("fine"))
          expect(readFileSync(path.join(parent, "ok.txt"), "utf8")).toBe("fine")
        }).pipe(stack(mine)),
      )
    }),
  )

  it.live("a sub-session that keeps out of nothing (it shares its parent's folders) is not wrapped either", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_shared"
      const { home, parent, mine, env } = setup(tmp.path, id, { plain: true })
      writeSessionFamily({ sessionID: id, parent: "ses_parent_fb", keepOut: [], env, home: tmp.path })
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const access = yield* FileAccess.Service
          const guarded = yield* access.resolve({ path: path.join(parent, "ok.txt"), kind: "file", session: id })
          const unguarded = yield* access.resolve({ path: path.join(parent, "ok.txt"), kind: "file" })
          expect(guarded.environment).toBe(unguarded.environment)
        }).pipe(stack(mine)),
      )
    }),
  )

  it.live("is not applied off macOS or to a remote environment", () => {
    const remote = { local: false, spawner: undefined, files: {} } as unknown as Environment.Interface
    const local = { local: true, spawner: undefined, files: {} } as unknown as Environment.Interface
    return Effect.sync(() => {
      expect(FileBoundary.apply(remote, "ses_fb_x", { root: "/tmp" })).toBe(remote)
      expect(FileBoundary.apply(local, "ses_fb_x", { root: "/tmp", platform: "linux" })).toBe(local)
    })
  })
})
