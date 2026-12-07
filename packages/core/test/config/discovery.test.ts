import path from "path"
import fs from "fs/promises"
import os from "os"
import { describe, expect, spyOn } from "bun:test"
import { Effect, Layer } from "effect"
import { ConfigDiscovery } from "@opencode/core/config/discovery"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Location } from "@opencode/core/location"
import { AbsolutePath } from "@opencode/core/schema"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { location } from "../fixture/location"
import { tmpdir } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const it = testEffect(Layer.empty)

function inFixture(root: string, target: string) {
  const relative = path.relative(root, target)
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

function discoverWith(
  root: string,
  directory: string,
  projectDirectory = directory,
  wrapFs?: (base: FSUtil.Interface) => Partial<FSUtil.Interface>,
) {
  const globalDir = path.join(root, "global")
  const fsLayer = wrapFs
    ? Layer.effect(
        FSUtil.Service,
        Effect.map(FSUtil.Service, (base) => FSUtil.Service.of({ ...base, ...wrapFs(base) })),
      ).pipe(Layer.provide(AppNodeBuilder.build(FSUtil.node)))
    : AppNodeBuilder.build(FSUtil.node)

  return ConfigDiscovery.discover({ system: false }).pipe(
    Effect.provide(
      Layer.mergeAll(
        fsLayer,
        Global.layerWith({ config: globalDir, home: path.join(globalDir, "home") }),
        Layer.succeed(
          Location.Service,
          Location.Service.of(
            location(
              { directory: AbsolutePath.make(directory) },
              { projectDirectory: AbsolutePath.make(projectDirectory) },
            ),
          ),
        ),
      ),
    ),
  )
}

/** Runs `discover` for a project with the molly brand on or off; `home` is `global.home`, `userHome` the account's real one. */
function discoverBranded(
  root: string,
  project: string,
  input: { brand: boolean; home: string; userHome?: string; projectRoot?: string },
) {
  const before = process.env.OPENCODE_BRAND
  if (input.brand) process.env.OPENCODE_BRAND = "molly"
  else delete process.env.OPENCODE_BRAND
  return ConfigDiscovery.discover({ system: false }, input.userHome === undefined ? undefined : { userHome: input.userHome }).pipe(
    Effect.provide(
      Layer.mergeAll(
        AppNodeBuilder.build(FSUtil.node),
        Global.layerWith({ config: path.join(root, "config"), home: input.home }),
        Layer.succeed(
          Location.Service,
          Location.Service.of(
            location(
              { directory: AbsolutePath.make(project) },
              { projectDirectory: AbsolutePath.make(input.projectRoot ?? project) },
            ),
          ),
        ),
      ),
    ),
    Effect.ensuring(
      Effect.sync(() => {
        if (before === undefined) delete process.env.OPENCODE_BRAND
        else process.env.OPENCODE_BRAND = before
      }),
    ),
  )
}

describe("ConfigDiscovery.discover", () => {
  it.live("skips resolve and stat calls for absent ancestor candidates while keeping watch paths", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          const ancestor = path.join(root, "ws", "org", "repo")
          const nested = path.join(ancestor, "packages", "feature")
          yield* Effect.promise(async () => {
            await fs.mkdir(path.join(ancestor, ".opencode"), { recursive: true })
            await fs.mkdir(nested, { recursive: true })
            await fs.writeFile(path.join(nested, "opencode.json"), "{}")
          })

          const resolved: string[] = []
          const dirChecks: string[] = []
          const sources = yield* discoverWith(root, nested, ancestor, (base) => ({
            resolve: (input) => {
              resolved.push(input)
              return base.resolve(input)
            },
            isDir: (input) => {
              dirChecks.push(input)
              return base.isDir(input)
            },
          }))

          const ws = path.join(root, "ws")
          const fixtureResolved = resolved.filter((item) => inFixture(ws, item))
          expect(fixtureResolved).not.toContain(path.join(nested, "opencode.jsonc"))
          expect(fixtureResolved).not.toContain(path.join(nested, ".opencode"))
          expect(fixtureResolved).not.toContain(path.join(ancestor, "opencode.json"))
          expect(fixtureResolved).toContain(path.join(nested, "opencode.json"))
          expect(fixtureResolved).toContain(path.join(ancestor, ".opencode"))

          expect(dirChecks.filter((item) => inFixture(ws, item))).toEqual([path.join(ancestor, ".opencode")])

          const wsDirect = sources.direct.filter((item) => inFixture(ws, item))
          expect(wsDirect).toContain(AbsolutePath.make(path.join(nested, "opencode.jsonc")))
          expect(wsDirect).toContain(AbsolutePath.make(path.join(nested, "opencode.json")))
          const wsProject = sources.project.filter((entry) => inFixture(ws, entry.path))
          expect(wsProject).toContainEqual({ path: AbsolutePath.make(path.join(ancestor, ".opencode")), present: true })
          expect(wsProject).toContainEqual({ path: AbsolutePath.make(path.join(nested, ".opencode")), present: false })
        }),
      ),
    ),
  )

  it.live("falls back to direct candidate probes when listing an ancestor directory is denied", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          const guarded = path.join(root, "guarded")
          const project = path.join(guarded, "project")
          yield* Effect.promise(async () => {
            await fs.mkdir(path.join(guarded, ".opencode"), { recursive: true })
            await fs.mkdir(project, { recursive: true })
          })

          const sources = yield* discoverWith(root, project, project, (base) => ({
            readDirectory: (target, options) =>
              target === guarded
                ? base.readDirectory(path.join(target, "unreadable-missing"), options)
                : base.readDirectory(target, options),
          }))
          expect(sources.project).toContainEqual({
            path: AbsolutePath.make(path.join(guarded, ".opencode")),
            present: true,
          })
        }),
      ),
    ),
  )

  it.live("probes candidates when readDirectory reports a differently cased entry", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          const project = path.join(root, "cased")
          yield* Effect.promise(() => fs.mkdir(path.join(project, ".opencode"), { recursive: true }))

          const sources = yield* discoverWith(root, project, project, (base) => ({
            readDirectory: (target, options) =>
              target === project ? Effect.succeed([".OPENCODE"]) : base.readDirectory(target, options),
          }))
          expect(sources.project).toContainEqual({
            path: AbsolutePath.make(path.join(project, ".opencode")),
            present: true,
          })
        }),
      ),
    ),
  )
  const personal = (root: string) => async () => {
    // The account's real home holds the personal folders and a repo with its own `.claude`.
    await fs.mkdir(path.join(root, "real", ".claude", "skills", "mine"), { recursive: true })
    await fs.mkdir(path.join(root, "real", ".agents", "skills", "mine"), { recursive: true })
    await fs.mkdir(path.join(root, "real", "work", "repo", ".claude", "skills", "repo-skill"), { recursive: true })
    await fs.mkdir(path.join(root, "real", "work", "repo", ".agents"), { recursive: true })
  }

  it.live("molly: the real ~/.claude and ~/.agents are not read when global.home points elsewhere", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          yield* Effect.promise(personal(root))
          const repo = path.join(root, "real", "work", "repo")
          const sources = yield* discoverBranded(root, repo, {
            brand: true,
            home: path.join(root, "fake"),
            userHome: path.join(root, "real"),
          })
          const real = path.join(root, "real")
          // The sources list every place a folder may appear later, so check the two that matter by path.
          expect(sources.claude).toContain(AbsolutePath.make(path.join(repo, ".claude")))
          expect(sources.agents).toContain(AbsolutePath.make(path.join(repo, ".agents")))
          for (const name of [".claude", ".agents"]) {
            expect(sources.claude).not.toContain(AbsolutePath.make(path.join(real, name)))
            expect(sources.agents).not.toContain(AbsolutePath.make(path.join(real, name)))
          }
        }),
      ),
    ),
  )

  it.live("molly: a project under the home keeps its own .claude and .agents, and ~/.agents is not a source", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          yield* Effect.promise(personal(root))
          const home = path.join(root, "real")
          const repo = path.join(home, "work", "repo")
          const sources = yield* discoverBranded(root, repo, { brand: true, home, userHome: home })
          expect(sources.claude).toContain(AbsolutePath.make(path.join(repo, ".claude")))
          expect(sources.agents).toContain(AbsolutePath.make(path.join(repo, ".agents")))
          for (const name of [".claude", ".agents"]) {
            expect(sources.claude).not.toContain(AbsolutePath.make(path.join(home, name)))
            expect(sources.agents).not.toContain(AbsolutePath.make(path.join(home, name)))
          }
        }),
      ),
    ),
  )

  it.live("molly: a project folder that is the home itself reads nothing from it", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          yield* Effect.promise(personal(root))
          const home = path.join(root, "real")
          const sources = yield* discoverBranded(root, home, { brand: true, home: path.join(root, "fake"), userHome: home })
          for (const name of [".claude", ".agents"]) {
            expect(sources.claude).not.toContain(AbsolutePath.make(path.join(home, name)))
            expect(sources.agents).not.toContain(AbsolutePath.make(path.join(home, name)))
          }
        }),
      ),
    ),
  )

  it.live("upstream behavior stays: without the molly brand ~/.agents is a source", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          yield* Effect.promise(personal(root))
          const home = path.join(root, "real")
          const repo = path.join(home, "work", "repo")
          const sources = yield* discoverBranded(root, repo, { brand: false, home, userHome: home })
          expect(sources.agents).toContain(AbsolutePath.make(path.join(home, ".agents")))
          expect(sources.claude).toContain(AbsolutePath.make(path.join(home, ".claude")))
        }),
      ),
    ),
  )
  it.live("molly: a .claude above the project root is not read, one between the root and the working directory is", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          const repo = path.join(root, "dev", "repo")
          const cwd = path.join(repo, "packages", "feature")
          yield* Effect.promise(async () => {
            await fs.mkdir(cwd, { recursive: true })
            for (const dir of [path.join(root, "dev"), repo, path.join(repo, "packages"), cwd])
              for (const name of [".claude", ".agents"]) await fs.mkdir(path.join(dir, name), { recursive: true })
          })
          const sources = yield* discoverBranded(root, cwd, {
            brand: true,
            home: path.join(root, "fake"),
            userHome: path.join(root, "nobody"),
            projectRoot: repo,
          })
          for (const dir of [repo, path.join(repo, "packages"), cwd]) {
            expect(sources.claude).toContain(AbsolutePath.make(path.join(dir, ".claude")))
            expect(sources.agents).toContain(AbsolutePath.make(path.join(dir, ".agents")))
          }
          // `~/dev/.claude` style: above the repository root.
          expect(sources.claude).not.toContain(AbsolutePath.make(path.join(root, "dev", ".claude")))
          expect(sources.agents).not.toContain(AbsolutePath.make(path.join(root, "dev", ".agents")))
        }),
      ),
    ),
  )

  it.live("molly: when the account's home cannot be read, only the project root and the working directory count", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          const repo = path.join(root, "real", "repo")
          const cwd = path.join(repo, "packages", "feature")
          yield* Effect.promise(async () => {
            await fs.mkdir(cwd, { recursive: true })
            for (const dir of [path.join(root, "real"), repo, path.join(repo, "packages"), cwd])
              for (const name of [".claude", ".agents"]) await fs.mkdir(path.join(dir, name), { recursive: true })
          })
          const failing = spyOn(os, "userInfo").mockImplementation(() => {
            throw new Error("no passwd entry")
          })
          const sources = yield* discoverBranded(root, cwd, {
            brand: true,
            home: path.join(root, "real"),
            projectRoot: repo,
          }).pipe(Effect.ensuring(Effect.sync(() => failing.mockRestore())))
          for (const dir of [repo, cwd]) expect(sources.claude).toContain(AbsolutePath.make(path.join(dir, ".claude")))
          expect(sources.claude).not.toContain(AbsolutePath.make(path.join(repo, "packages", ".claude")))
          // The home that `$HOME` names is still shut out.
          for (const name of [".claude", ".agents"]) {
            expect(sources.claude).not.toContain(AbsolutePath.make(path.join(root, "real", name)))
            expect(sources.agents).not.toContain(AbsolutePath.make(path.join(root, "real", name)))
          }
        }),
      ),
    ),
  )
})
