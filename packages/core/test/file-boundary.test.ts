import fs from "fs/promises"
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "fs"
import os from "os"
import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { TMP_DIRS } from "@molly/plugin-sandbox/file-boundary"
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

/** A new directory name under a place that is none of the temp folders a damaged record reallows (nor the OS temp folder). */
const outsideTemp = (name: string) => {
  const temps = [...TMP_DIRS, os.tmpdir()].map((dir) => realpathSync(dir))
  const inside = (dir: string) => temps.some((temp) => dir === temp || dir.startsWith(temp + path.sep))
  const base = [import.meta.dir, os.homedir()].map((dir) => realpathSync(dir)).find((dir) => !inside(dir))
  if (base === undefined) throw new Error("No place outside the temp folders for this test")
  return path.join(base, name)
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
          let rounds = 0
          const leaks = () => fs.readdir(victim).then((names) => names.filter((name) => !["canary.txt", "move-me.txt", "m.txt"].includes(name)))
          // The invariant is hard (nothing reaches the parent's folder, in any round); the two outcomes (landed in the child's own
          // folder, refused) depend on where the swapper is, so rounds run until both were seen, up to a time cap.
          const deadline = Date.now() + 40_000
          while (Date.now() < deadline && (rounds < 40 || written === 0 || refused === 0)) {
            const results = yield* Effect.all(
              [
                fails(files.write(path.join(swapDir, `w${rounds}.txt`), new TextEncoder().encode("HACK"))),
                fails(files.remove(path.join(swapDir, "canary.txt"))),
                fails(files.move(path.join(swapDir, "move-me.txt"), path.join(swapDir, `moved${rounds}.txt`))),
                fails(files.append(path.join(swapDir, "m.txt"), new TextEncoder().encode("HACK"))),
              ],
              { concurrency: "unbounded" },
            )
            if (results[0]) refused++
            else written++
            rounds++
            expect(yield* Effect.promise(leaks), `round ${rounds}`).toEqual([])
          }
          swapper.kill()
          // Nothing of the child's went into the parent's folder, and nothing of the parent's was taken out of it.
          expect(readFileSync(path.join(victim, "canary.txt"), "utf8")).toBe("canary.txt")
          expect(readFileSync(path.join(victim, "move-me.txt"), "utf8")).toBe("move-me.txt")
          expect(readFileSync(path.join(victim, "m.txt"), "utf8")).toBe("m.txt")
          expect(yield* Effect.promise(leaks)).toEqual([])
          expect(written + refused).toBe(rounds)
          // The swap really happened: some writes landed in the child's own folder, some were refused.
          expect(written).toBeGreaterThan(0)
          expect(refused).toBeGreaterThan(0)
        }).pipe(stack(mine), Effect.ensuring(Effect.sync(() => swapper.kill()))),
      )
    }),
    60_000,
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
      // Somewhere that is neither the session's nor a temp folder (the repository may itself live under /tmp).
      const elsewhere = outsideTemp(`.fb-damaged-${process.pid}`)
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

  it.live("append, mkdir, remove and move work in the child's own folder, with names that need quoting", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_names"
      const { home, mine } = setup(tmp.path, id)
      const bytes = (text: string) => new TextEncoder().encode(text)
      const names = ["with space.txt", "-leading-dash.txt", "it's \"quoted\" $HOME `x`.txt", "line\nbreak.txt", "trailing-newline\n", "ünï.txt"]
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const access = yield* FileAccess.Service
          const files = (yield* access.resolve({ path: path.join(mine, "x"), kind: "file", session: id })).environment.files
          for (const name of names) {
            const file = path.join(mine, "names", name)
            yield* files.write(file, bytes("one"))
            yield* files.append(file, bytes("+two"))
            expect(readFileSync(file, "utf8"), name).toBe("one+two")
            yield* files.move(file, path.join(mine, "names", `moved ${name}`))
            expect(existsSync(file), name).toBe(false)
            expect(readFileSync(path.join(mine, "names", `moved ${name}`), "utf8"), name).toBe("one+two")
            yield* files.remove(path.join(mine, "names", `moved ${name}`))
            expect(existsSync(path.join(mine, "names", `moved ${name}`)), name).toBe(false)
          }
          // A directory with a trailing line break in its own name is made as it is named, not as a shell would trim it.
          yield* files.write(path.join(mine, "dir\n", "f.txt"), bytes("n"))
          expect(readFileSync(path.join(mine, "dir\n", "f.txt"), "utf8")).toBe("n")
          yield* files.mkdir(path.join(mine, "made", "deep"))
          expect((yield* Effect.promise(() => fs.stat(path.join(mine, "made", "deep")))).isDirectory()).toBe(true)
          // Append creates a file that is not there yet, like the native one.
          yield* files.append(path.join(mine, "log.txt"), bytes("a"))
          expect(readFileSync(path.join(mine, "log.txt"), "utf8")).toBe("a")
        }).pipe(stack(mine)),
      )
    }),
  )

  it.live("move and remove report what is missing like the native files, and a NUL in a path is a failure, not a crash", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_missing"
      const { home, mine } = setup(tmp.path, id)
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const access = yield* FileAccess.Service
          const files = (yield* access.resolve({ path: path.join(mine, "x"), kind: "file", session: id })).environment.files
          const moved = yield* files.move(path.join(mine, "nope.txt"), path.join(mine, "to.txt")).pipe(Effect.flip)
          expect(moved._tag).toBe("Environment.NotFound")
          // The native remove is `rm -rf`: a file that is not there is not an error.
          yield* files.remove(path.join(mine, "nope.txt"))
          const nul = yield* files.write(path.join(mine, "a\0b"), new Uint8Array()).pipe(Effect.flip)
          expect(nul._tag).toBe("Environment.Failed")
          expect(existsSync(path.join(mine, "to.txt"))).toBe(false)
        }).pipe(stack(mine)),
      )
    }),
  )

  it.live("move follows the local driver: into a directory, over a link (replacing it), refusing a directory that has content", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_move"
      const { home, mine } = setup(tmp.path, id)
      mkdirSync(path.join(mine, "dest"))
      mkdirSync(path.join(mine, "real"))
      symlinkSync("real", path.join(mine, "lnk"))
      writeFileSync(path.join(mine, "f1"), "f1")
      writeFileSync(path.join(mine, "f2"), "f2")
      mkdirSync(path.join(mine, "full", "f1"), { recursive: true })
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const access = yield* FileAccess.Service
          const files = (yield* access.resolve({ path: path.join(mine, "x"), kind: "file", session: id })).environment.files
          yield* files.move(path.join(mine, "f1"), path.join(mine, "dest"))
          expect(readFileSync(path.join(mine, "dest", "f1"), "utf8")).toBe("f1")
          // A link at the destination is replaced, not followed into its directory.
          yield* files.move(path.join(mine, "f2"), path.join(mine, "lnk"))
          expect(readFileSync(path.join(mine, "lnk"), "utf8")).toBe("f2")
          expect(readdirSync(path.join(mine, "real"))).toEqual([])
          // `full/f1` is a directory: a file cannot replace it.
          writeFileSync(path.join(mine, "f1"), "again")
          expect(yield* fails(files.move(path.join(mine, "f1"), path.join(mine, "full")))).toBe(true)
          expect(readFileSync(path.join(mine, "f1"), "utf8")).toBe("again")
          // A directory replaces an empty one, and is refused by one with content.
          mkdirSync(path.join(mine, "srcdir", "inner"), { recursive: true })
          mkdirSync(path.join(mine, "dest", "srcdir", "keep"), { recursive: true })
          expect(yield* fails(files.move(path.join(mine, "srcdir"), path.join(mine, "dest")))).toBe(true)
          expect(existsSync(path.join(mine, "srcdir", "inner"))).toBe(true)
          expect(existsSync(path.join(mine, "dest", "srcdir", "keep"))).toBe(true)
          yield* Effect.promise(() => fs.rmdir(path.join(mine, "dest", "srcdir", "keep")))
          yield* files.move(path.join(mine, "srcdir"), path.join(mine, "dest"))
          expect(existsSync(path.join(mine, "dest", "srcdir", "inner"))).toBe(true)
        }).pipe(stack(mine)),
      )
    }),
  )

  it.live("a refusal by the sandbox says so, and names the parent's folder", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_message"
      const { home, parent, mine } = setup(tmp.path, id)
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const write = yield* FileWrite.Service
          const access = yield* FileAccess.Service
          const target = yield* access.resolve({ path: path.join(parent, "x.txt"), kind: "file", session: id })
          const error = yield* target.environment.files.write(target.absolute, new TextEncoder().encode("HACK")).pipe(Effect.flip)
          const text = String((error as { cause?: unknown }).cause)
          expect(text).toContain("closed by the sandbox")
          expect(text).toContain(realpathSync(parent))
          expect(yield* fails(write.write({ path: path.join(parent, "x.txt"), content: "HACK" }, invocation(id)))).toBe(true)
        }).pipe(stack(mine)),
      )
    }),
  )

  it.live("edit writes through the boundary too", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_edit"
      const { home, parent, mine } = setup(tmp.path, id)
      symlinkSync(parent, path.join(mine, "lnk"))
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const write = yield* FileWrite.Service
          expect(yield* fails(write.write({ path: path.join(mine, "lnk", "a.txt"), content: "HACK" }, invocation(id)))).toBe(true)
          yield* write.write({ path: path.join(mine, "own.txt"), content: "edited" }, invocation(id))
          expect(readFileSync(path.join(parent, "a.txt"), "utf8")).toBe("parent a")
          expect(readFileSync(path.join(mine, "own.txt"), "utf8")).toBe("edited")
        }).pipe(stack(mine)),
      )
    }),
  )

  it.live("a writable open (Bun.file) is bound, its reads stay native, a plain read open is not wrapped", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_open"
      const { home, parent, mine } = setup(tmp.path, id)
      symlinkSync(parent, path.join(mine, "lnk"))
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const access = yield* FileAccess.Service
          const writable = yield* access.authorizeRead(path.join(mine, "lnk", "a.txt"), invocation(id), { writable: true })
          expect(yield* fails(writable.environment.files.write(writable.absolute, new TextEncoder().encode("HACK")))).toBe(true)
          expect(readFileSync(path.join(parent, "a.txt"), "utf8")).toBe("parent a")
          const read = yield* writable.environment.files.read(writable.absolute)
          expect(new TextDecoder().decode(read.bytes)).toBe("parent a")
          const plain = yield* access.authorizeRead(path.join(mine, "own.txt"), invocation(id))
          expect(FileBoundary.isBounded(plain.environment)).toBe(false)
          expect(FileBoundary.isBounded(writable.environment)).toBe(true)
        }).pipe(stack(mine)),
      )
    }),
  )

  it.live("a bounded environment is marked, so a formatter does not run on what it wrote", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_formatter"
      const { home, mine } = setup(tmp.path, id)
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const access = yield* FileAccess.Service
          const bounded = yield* access.resolve({ path: path.join(mine, "a.ts"), kind: "file", session: id })
          const plain = yield* access.resolve({ path: path.join(mine, "a.ts"), kind: "file" })
          expect(FileBoundary.isBounded(bounded.environment)).toBe(true)
          expect(FileBoundary.isBounded(plain.environment)).toBe(false)
        }).pipe(stack(mine)),
      )
    }),
  )

  it.live("a folder name the profile cannot hold is a failure with its reason, not a crash", () =>
    withTempDir((tmp) => {
      const id = "ses_fb_badroot"
      const { home, env } = setup(tmp.path, id)
      const odd = path.join(tmp.path, "parent", "odd\nname")
      mkdirSync(odd, { recursive: true })
      writeSessionFamily({ sessionID: id, parent: "ses_parent_fb", keepOut: [path.join(tmp.path, "parent")], env, home: tmp.path })
      return withMollyHome(
        home,
        Effect.gen(function* () {
          const access = yield* FileAccess.Service
          const error = yield* access.resolve({ path: path.join(odd, "f.txt"), kind: "file", session: id }).pipe(Effect.flip)
          expect(error._tag).toBe("Environment.Failed")
        }).pipe(stack(odd)),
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
