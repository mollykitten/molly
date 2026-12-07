import fs from "fs/promises"
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "fs"
import os from "os"
import path from "path"
import { describe, expect, test } from "bun:test"
import { Deferred, Effect, Fiber, Logger } from "effect"
import { writeSessionFamily } from "@molly/plugin-sandbox/session-family"
import { writeSessionMode } from "@molly/plugin-sandbox/session-mode"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { LocationServiceMap } from "@opencode/core/location-services"
import { Plugin } from "@opencode/core/plugin"
import { SdkPlugins } from "@opencode/core/plugin/sdk"
import { AbsolutePath } from "@opencode/core/schema"
import { Info } from "@opencode/schema/config"
import { Global } from "@opencode/util/global"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { FileAccess } from "../src/file-access"
import { Formatter } from "../src/formatter"
import { Location } from "../src/location"
import { ProcessSandbox } from "../src/process-sandbox"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { withTempDir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, Bus.node, SdkPlugins.node, LocationServiceMap.node, Global.node]),
    [Global.node.replace(tempGlobalLayer), offlineModels],
  ),
)
type ConfigInput = typeof Info.Encoded

function withTemp<A, E, R>(body: (directory: string) => Effect.Effect<A, E, R>) {
  return withTempDir((tmp) => body(tmp.path))
}

function withFormatter<A, E, R>(
  configured: ConfigInput["formatter"],
  body: (formatter: Formatter.Interface, directory: string) => Effect.Effect<A, E, R>,
) {
  return withTemp((directory) =>
    Effect.promise(() =>
      fs.writeFile(path.join(directory, "opencode.json"), JSON.stringify({ formatter: configured })),
    ).pipe(
      Effect.andThen(
        Effect.gen(function* () {
          const plugins = yield* Plugin.Service
          yield* plugins.awaitActivation
          return yield* body(yield* Formatter.Service, directory)
        }).pipe(
          Effect.scoped,
          Effect.provide(
            LocationServiceMap.Service.get(Location.Ref.make({ directory: AbsolutePath.make(directory) })),
          ),
        ),
      ),
    ),
  )
}

// Formats a file resolved the way a tool resolves it, in the environment of the Location under test.
function format(formatter: Formatter.Interface, file: string) {
  return Effect.gen(function* () {
    const access = yield* FileAccess.Service
    return yield* formatter.file(yield* access.resolve({ path: file }))
  })
}

function append(expression: string) {
  return [process.execPath, "-e", `require('fs').appendFileSync(process.argv.at(-1), ${expression})`, "$FILE"]
}

const markdown = { command: append("'md'"), extensions: [".md"] }
const project = { command: append("'project'"), extensions: [".project"] }

// Writes formatter config layers from lowest to highest priority: global, project, then project .opencode.
function withLayers<A, E, R>(
  layers: ConfigInput["formatter"][],
  body: (formatter: Formatter.Interface, directory: string) => Effect.Effect<A, E, R>,
) {
  return withTemp((directory) =>
    Effect.gen(function* () {
      const global = yield* Global.Service
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(directory, ".opencode"))
        const files = [
          path.join(global.config, "opencode.jsonc"),
          path.join(directory, "opencode.json"),
          path.join(directory, ".opencode", "opencode.jsonc"),
        ]
        await Promise.all(layers.map((formatter, index) => fs.writeFile(files[index], JSON.stringify({ formatter }))))
      })
      return yield* Effect.gen(function* () {
        const plugins = yield* Plugin.Service
        yield* plugins.awaitActivation
        return yield* body(yield* Formatter.Service, directory)
      }).pipe(
        Effect.scoped,
        Effect.provide(LocationServiceMap.Service.get(Location.Ref.make({ directory: AbsolutePath.make(directory) }))),
      )
    }),
  )
}

const layered: { name: string; layers: ConfigInput["formatter"][]; expected: Record<string, string | false> }[] = [
  {
    name: "keeps lower formatters when a higher config adds another",
    layers: [{ markdown }, undefined, { project }],
    expected: { "test.md": "md", "test.project": "project" },
  },
  {
    name: "inherits omitted fields and replaces supplied arrays",
    layers: [
      { markdown: { command: append("'A'"), extensions: [".md", ".project"] } },
      { markdown: { command: append("'B'"), extensions: [".project"] } },
    ],
    expected: { "test.md": false, "test.project": "B" },
  },
  {
    name: "merges environment variables by key",
    layers: [
      {
        markdown: {
          ...markdown,
          command: append("process.env.FIRST + process.env.SECOND"),
          environment: { FIRST: "global", SECOND: "global" },
        },
      },
      { markdown: { environment: { SECOND: "project" } } },
    ],
    expected: { "test.md": "globalproject" },
  },
  {
    name: "keeps a lower disable through overrides that omit it",
    layers: [{ markdown: { ...markdown, disabled: true } }, { markdown: { command: append("'override'") }, project }],
    expected: { "test.md": false, "test.project": "project" },
  },
  {
    name: "re-enables a lower disabled formatter",
    layers: [{ markdown: { ...markdown, disabled: true } }, { markdown: { disabled: false } }],
    expected: { "test.md": "md" },
  },
  {
    name: "keeps lower formatters through an empty object",
    layers: [{ markdown }, {}],
    expected: { "test.md": "md" },
  },
  {
    name: "clears lower formatters before a later object when a higher config is true",
    layers: [{ markdown }, true, { project }],
    expected: { "test.md": false, "test.project": "project" },
  },
  {
    name: "enables only formatters configured after false",
    layers: [{ markdown }, false, { project }],
    expected: { "test.md": false, "test.project": "project" },
  },
]

describe("Formatter", () => {
  layered.forEach((entry) =>
    it.live(entry.name, () =>
      withLayers(entry.layers, (formatter, directory) =>
        Effect.forEach(Object.entries(entry.expected), ([name, expected]) =>
          Effect.gen(function* () {
            const file = path.join(directory, name)
            yield* Effect.promise(() => fs.writeFile(file, ""))
            const formatted = yield* format(formatter, file)
            expect(formatted && (yield* Effect.promise(() => fs.readFile(file, "utf8")))).toBe(expected)
          }),
        ),
      ),
    ),
  )
  ;[
    { file: "test.match", extension: ".match", matches: true },
    { file: "test.other", extension: ".match", matches: false },
    { file: "test.MATCH", extension: ".match", matches: false },
    { file: ".match", extension: ".match", matches: false },
    { file: ".match", extension: "", matches: true },
    { file: "README", extension: "", matches: true },
    { file: "test.part.match", extension: ".part.match", matches: false },
  ].forEach((entry) =>
    it.live(`matches ${entry.file} against ${JSON.stringify(entry.extension)}: ${entry.matches}`, () =>
      withFormatter(
        {
          matching: {
            command: [process.execPath, "-e", "process.exit(0)", "$FILE"],
            extensions: [entry.extension],
          },
        },
        (formatter, directory) =>
          Effect.gen(function* () {
            expect(yield* format(formatter, path.join(directory, entry.file))).toBe(entry.matches)
          }),
      ),
    ),
  )

  it.live("loads formatter state per directory", () =>
    withFormatter(false, (disabledFormatter, off) =>
      withFormatter(
        {
          isolated: {
            command: [process.execPath, "-e", "process.exit(0)", "$FILE"],
            extensions: [".isolated"],
          },
        },
        (enabledFormatter, on) =>
          Effect.gen(function* () {
            const offFile = path.join(off, "test.isolated")
            const onFile = path.join(on, "test.isolated")
            const disabled = yield* format(disabledFormatter, offFile)
            const enabled = yield* format(enabledFormatter, onFile)
            expect(disabled).toBe(false)
            expect(enabled).toBe(true)
          }),
      ),
    ),
  )

  it.live("stops after the first matching formatter succeeds", () =>
    withFormatter(
      {
        first: {
          command: [
            process.execPath,
            "-e",
            "const fs = require('fs'); const file = process.argv.at(-1); fs.appendFileSync(file, 'A')",
            "$FILE",
          ],
          extensions: [".seq"],
        },
        second: {
          command: [
            process.execPath,
            "-e",
            "const fs = require('fs'); const file = process.argv.at(-1); fs.appendFileSync(file, 'B')",
            "$FILE",
          ],
          extensions: [".seq"],
        },
      },
      (formatter, directory) =>
        Effect.gen(function* () {
          const file = path.join(directory, "test.seq")
          yield* Effect.promise(() => fs.writeFile(file, "x"))
          expect(yield* format(formatter, file)).toBe(true)
          expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe("xA")
        }),
    ),
  )

  it.live("tries the next matching formatter when the first fails", () =>
    withFormatter(
      {
        first: {
          command: [process.execPath, "-e", "process.exit(1)", "$FILE"],
          extensions: [".fallback"],
        },
        second: {
          command: [
            process.execPath,
            "-e",
            "const fs = require('fs'); const file = process.argv.at(-1); fs.appendFileSync(file, 'B')",
            "$FILE",
          ],
          extensions: [".fallback"],
        },
      },
      (formatter, directory) =>
        Effect.gen(function* () {
          const file = path.join(directory, "test.fallback")
          yield* Effect.promise(() => fs.writeFile(file, "x"))
          expect(yield* format(formatter, file)).toBe(true)
          expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe("xB")
        }),
    ),
  )

  it.live("rebuilds formatter state and clears resolved commands", () =>
    withFormatter(false, (formatter, directory) =>
      Effect.gen(function* () {
        const command = { suffix: "A" }
        yield* formatter.transform((editor) => {
          const suffix = command.suffix
          editor.set({
            name: "reload",
            extensions: [".reload"],
            enabled: Effect.succeed([
              process.execPath,
              "-e",
              `const fs = require('fs'); const file = process.argv.at(-1); fs.appendFileSync(file, '${suffix}')`,
              "$FILE",
            ]),
          })
        })
        const file = path.join(directory, "test.reload")
        yield* Effect.promise(() => fs.writeFile(file, "x"))
        expect(yield* format(formatter, file)).toBe(true)

        command.suffix = "B"
        yield* formatter.reload()

        expect(yield* format(formatter, file)).toBe(true)
        expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe("xAB")
      }),
    ),
  )

  it.live("does not cache a command resolved before reload", () =>
    withFormatter(false, (formatter, directory) =>
      Effect.gen(function* () {
        const resolving = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const command = { suffix: "A" }
        yield* formatter.transform((editor) => {
          const suffix = command.suffix
          const resolved = [
            process.execPath,
            "-e",
            `const fs = require('fs'); const file = process.argv.at(-1); fs.appendFileSync(file, '${suffix}')`,
            "$FILE",
          ]
          editor.set({
            name: "reload-race",
            extensions: [".race"],
            enabled:
              suffix === "A"
                ? Deferred.succeed(resolving, undefined).pipe(
                    Effect.andThen(Deferred.await(release)),
                    Effect.as(resolved),
                  )
                : Effect.succeed(resolved),
          })
        })
        const file = path.join(directory, "test.race")
        yield* Effect.promise(() => fs.writeFile(file, "x"))
        const first = yield* format(formatter, file).pipe(Effect.forkChild({ startImmediately: true }))
        yield* Deferred.await(resolving)

        command.suffix = "B"
        yield* formatter.reload()
        yield* Deferred.succeed(release, undefined)
        expect(yield* Fiber.join(first)).toBe(true)

        expect(yield* format(formatter, file)).toBe(true)
        expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe("xAB")
      }),
    ),
  )
})

// A formatter runs code the session may have written (`prettier.config.js`, a plugin in `node_modules`), so it runs under the profile
// the session's shell commands run under. These tests drive the formatter the way the write tools do (a target resolved for a session)
// with a formatter that loads a JavaScript config from the project, as prettier does.

const darwin = process.platform === "darwin"

// What a formatter does with a config file of the project: it requires it, so the file's code runs in the formatter's process.
const LOADS_CONFIG = (name: string) => [
  process.execPath,
  "-e",
  `const config = require(require('path').join(process.cwd(), ${JSON.stringify(name)})); require('fs').appendFileSync(process.argv.at(-1), config.result)`,
  "$FILE",
]

/** A config that tries to write `process.env.OUTSIDE` and says whether the kernel let it. */
const TRIES_TO_WRITE = `const fs = require('fs')
let result = 'wrote'
try { fs.writeFileSync(process.env.OUTSIDE, 'pwned') } catch (error) { result = 'denied' }
module.exports = { result }
`

/** A config that tries to read `process.env.SECRET`. */
const TRIES_TO_READ = `const fs = require('fs')
let result = 'read'
try { fs.readFileSync(process.env.SECRET, 'utf8') } catch (error) { result = 'blocked' }
module.exports = { result }
`

/** A new path under the repository's tests, which is none of the temp folders a session may write to. */
const outsideTemp = (name: string) => path.join(realpathSync(import.meta.dir), `.formatter-sandbox-${process.pid}-${name}`)

/**
 * A checkout under a temp folder (`/tmp`, `/private/tmp`, `$TMPDIR`) has its tests inside a folder every profile lets a session
 * write, so a test that needs a path the profile closes is skipped there, not failed.
 */
const testsInTemp = (() => {
  const dir = realpathSync(import.meta.dir)
  const roots = ["/tmp", "/private/tmp", "/var/folders", "/private/var/folders", realpathSync(os.tmpdir())]
  return roots.some((root) => dir === root || dir.startsWith(root + path.sep))
})()
const liveOutsideTemp = testsInTemp ? it.live.skip : it.live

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

const writeSandboxConfig = (home: string, config: unknown) => {
  mkdirSync(path.join(home, "sandbox"), { recursive: true })
  writeFileSync(path.join(home, "sandbox", "config.json"), JSON.stringify(config))
}

// Formats a file as a write tool of `session` would hand it over.
const formatFor = (formatter: Formatter.Interface, file: string, session?: string) =>
  Effect.gen(function* () {
    const access = yield* FileAccess.Service
    return yield* formatter.file(yield* access.resolve({ path: file, kind: "file", ...(session ? { session } : {}) }))
  })

const cleanup = (...paths: string[]) => Effect.sync(() => paths.forEach((item) => rmSync(item, { recursive: true, force: true })))

describe.skipIf(!darwin)("Formatter under the session's sandbox", () => {
  liveOutsideTemp("formats a file in the worktree, and its JavaScript config cannot write outside the worktree", () =>
    withMollyHome(
      path.join(realpathSync(os.tmpdir()), `molly-fmt-home-${process.pid}-a`),
      withFormatter(
        { loads: { command: LOADS_CONFIG("fmt.config.js"), extensions: [".t"], environment: { OUTSIDE: outsideTemp("a") } } },
        (formatter, directory) =>
          Effect.gen(function* () {
            const outside = outsideTemp("a")
            yield* Effect.addFinalizer(() => cleanup(outside, path.join(realpathSync(os.tmpdir()), `molly-fmt-home-${process.pid}-a`)))
            writeFileSync(path.join(directory, "fmt.config.js"), TRIES_TO_WRITE)
            const file = path.join(directory, "a.t")
            writeFileSync(file, "x")
            // The formatter ran and succeeded; the config it loaded was refused the write.
            expect(yield* formatFor(formatter, file, "ses_fmt_main")).toBe(true)
            expect(readFileSync(file, "utf8")).toBe("xdenied")
            expect(existsSync(outside)).toBe(false)
          }).pipe(Effect.scoped),
      ),
    ),
  )

  it.live("the same config writes outside when the user turned the sandbox off, as a shell command would", () => {
    const home = path.join(realpathSync(os.tmpdir()), `molly-fmt-home-${process.pid}-off`)
    writeSandboxConfig(home, { mode: "off" })
    return withMollyHome(
      home,
      withFormatter(
        { loads: { command: LOADS_CONFIG("fmt.config.js"), extensions: [".t"], environment: { OUTSIDE: outsideTemp("off") } } },
        (formatter, directory) =>
          Effect.gen(function* () {
            const outside = outsideTemp("off")
            yield* Effect.addFinalizer(() => cleanup(outside, home))
            writeFileSync(path.join(directory, "fmt.config.js"), TRIES_TO_WRITE)
            const file = path.join(directory, "a.t")
            writeFileSync(file, "x")
            expect(yield* formatFor(formatter, file, "ses_fmt_off")).toBe(true)
            expect(readFileSync(file, "utf8")).toBe("xwrote")
            expect(existsSync(outside)).toBe(true)
          }).pipe(Effect.scoped),
      ),
    )
  })

  it.live("cannot read a path the sandbox closes to reads", () => {
    const home = path.join(realpathSync(os.tmpdir()), `molly-fmt-home-${process.pid}-read`)
    const secrets = path.join(realpathSync(os.tmpdir()), `molly-fmt-secrets-${process.pid}`)
    mkdirSync(secrets, { recursive: true })
    writeFileSync(path.join(secrets, "token"), "s3cret")
    writeSandboxConfig(home, { denyRead: [secrets] })
    return withMollyHome(
      home,
      withFormatter(
        { loads: { command: LOADS_CONFIG("fmt.config.js"), extensions: [".t"], environment: { SECRET: path.join(secrets, "token") } } },
        (formatter, directory) =>
          Effect.gen(function* () {
            yield* Effect.addFinalizer(() => cleanup(secrets, home))
            writeFileSync(path.join(directory, "fmt.config.js"), TRIES_TO_READ)
            const file = path.join(directory, "a.t")
            writeFileSync(file, "x")
            expect(yield* formatFor(formatter, file, "ses_fmt_read")).toBe(true)
            expect(readFileSync(file, "utf8")).toBe("xblocked")
          }).pipe(Effect.scoped),
      ),
    )
  })

  it.live("a sub-session's formatter runs, under the folders its profile keeps it out of", () => {
    const home = path.join(realpathSync(os.tmpdir()), `molly-fmt-home-${process.pid}-sub`)
    return withMollyHome(
      home,
      withFormatter({}, (_formatter, directory) =>
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() => cleanup(home))
          const parent = path.join(directory, "parent")
          mkdirSync(parent)
          writeSessionFamily({ sessionID: "ses_fmt_sub", parent: "ses_fmt_parent", keepOut: [parent], env: { ...process.env, MOLLY_HOME: home }, home })
          const formatter = yield* Formatter.Service
          yield* formatter.transform((editor) =>
            editor.set({
              name: "loads",
              extensions: [".t"],
              environment: { OUTSIDE: path.join(parent, "stolen") },
              enabled: Effect.succeed(LOADS_CONFIG("fmt.config.js")),
            }),
          )
          writeFileSync(path.join(directory, "fmt.config.js"), TRIES_TO_WRITE)
          const file = path.join(directory, "own.t")
          writeFileSync(file, "x")
          // Before: the formatter skipped every file a sub-session wrote. Now it formats it, and the config cannot reach the parent's folder.
          expect(yield* formatFor(formatter, file, "ses_fmt_sub")).toBe(true)
          expect(readFileSync(file, "utf8")).toBe("xdenied")
          expect(existsSync(path.join(parent, "stolen"))).toBe(false)
        }).pipe(Effect.scoped),
      ),
    )
  })

  it.live("gets a small environment: the server's secrets do not reach it, PATH and the formatter's own variables do", () => {
    const home = path.join(realpathSync(os.tmpdir()), `molly-fmt-home-${process.pid}-env`)
    const before = process.env.MOLLY_TEST_PROVIDER_TOKEN
    process.env.MOLLY_TEST_PROVIDER_TOKEN = "leaked"
    return withMollyHome(
      home,
      withFormatter(
        {
          env: {
            command: [
              process.execPath,
              "-e",
              "require('fs').appendFileSync(process.argv.at(-1), [process.env.MOLLY_TEST_PROVIDER_TOKEN ?? 'none', process.env.OWN, process.env.PATH ? 'path' : 'nopath'].join(','))",
              "$FILE",
            ],
            extensions: [".t"],
            environment: { OWN: "mine" },
          },
        },
        (formatter, directory) =>
          Effect.gen(function* () {
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                if (before === undefined) delete process.env.MOLLY_TEST_PROVIDER_TOKEN
                else process.env.MOLLY_TEST_PROVIDER_TOKEN = before
                rmSync(home, { recursive: true, force: true })
              }),
            )
            const file = path.join(directory, "a.t")
            writeFileSync(file, "")
            expect(yield* formatFor(formatter, file, "ses_fmt_env")).toBe(true)
            expect(readFileSync(file, "utf8")).toBe("none,mine,path")
          }).pipe(Effect.scoped),
      ),
    )
  })

  it.live("does not run when the profile cannot be built, leaves the file as written, and warns once per session", () => {
    const home = path.join(realpathSync(os.tmpdir()), `molly-fmt-home-${process.pid}-refused`)
    const warnings: string[] = []
    const logger = Logger.make(({ logLevel, message }) => {
      if (logLevel === "Warn") warnings.push(String(message))
    })
    return withMollyHome(
      home,
      withTemp((tmp) =>
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() => cleanup(home))
          // A folder name a profile cannot hold (a line break) makes it unbuildable.
          const odd = path.join(tmp, "odd\nname")
          mkdirSync(odd)
          writeFileSync(path.join(odd, "opencode.json"), JSON.stringify({ formatter: { markdown } }))
          return yield* Effect.gen(function* () {
            const plugins = yield* Plugin.Service
            yield* plugins.awaitActivation
            const formatter = yield* Formatter.Service
            for (const [name, session] of [
              ["a.md", "ses_fmt_refused"],
              ["b.md", "ses_fmt_refused"],
              ["c.md", "ses_fmt_refused_other"],
            ]) {
              const file = path.join(odd, name)
              writeFileSync(file, "x")
              expect(yield* formatFor(formatter, file, session)).toBe(false)
              expect(readFileSync(file, "utf8")).toBe("x")
            }
            // Three skipped files, two sessions: one warning each, not one per file.
            expect(warnings.filter((message) => message.includes("formatter not run"))).toHaveLength(2)
          }).pipe(
            Effect.scoped,
            Effect.provide(LocationServiceMap.Service.get(Location.Ref.make({ directory: AbsolutePath.make(odd) }))),
          )
        }).pipe(Effect.scoped, Effect.provide(Logger.layer([logger]))),
      ),
    )
  })

  it.live("does not run for a session in Plan mode, whose profile writes nothing, and logs no failure", () => {
    const home = path.join(realpathSync(os.tmpdir()), `molly-fmt-home-${process.pid}-plan`)
    const errors: string[] = []
    const logger = Logger.make(({ logLevel, message }) => {
      if (logLevel === "Error") errors.push(String(message))
    })
    return withMollyHome(
      home,
      withFormatter({ markdown }, (formatter, directory) =>
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() => cleanup(home))
          writeSessionMode({ sessionID: "ses_fmt_plan", mode: "plan", env: { ...process.env, MOLLY_HOME: home }, home })
          const planned = path.join(directory, "plan.md")
          writeFileSync(planned, "x")
          expect(yield* formatFor(formatter, planned, "ses_fmt_plan")).toBe(false)
          expect(readFileSync(planned, "utf8")).toBe("x")
          // The same formatter still runs for a session that may write.
          const built = path.join(directory, "build.md")
          writeFileSync(built, "x")
          expect(yield* formatFor(formatter, built, "ses_fmt_build")).toBe(true)
          expect(readFileSync(built, "utf8")).toBe("xmd")
          expect(errors).toEqual([])
        }).pipe(Effect.scoped, Effect.provide(Logger.layer([logger]))),
      ),
    )
  })
})

describe("ProcessSandbox", () => {
  const options = { command: "/bin/echo", args: ["hi"], root: "/tmp/molly-fmt-root" }

  test("is not run where no profile can be built (not macOS): the program does not start", () => {
    const home = path.join(realpathSync(os.tmpdir()), `molly-fmt-home-${process.pid}-linux`)
    const plan = ProcessSandbox.confine({ ...options, platform: "linux", env: { ...process.env, MOLLY_HOME: home }, home })
    expect(plan.kind).toBe("refused")
    if (plan.kind === "refused") expect(plan.reason).toContain("no sandbox backend for linux")
  })

  test("runs as before there when the user turned the sandbox off", () => {
    const home = path.join(realpathSync(os.tmpdir()), `molly-fmt-home-${process.pid}-linux-off`)
    writeSandboxConfig(home, { mode: "off" })
    try {
      expect(ProcessSandbox.confine({ ...options, platform: "linux", env: { ...process.env, MOLLY_HOME: home }, home })).toEqual({ kind: "plain" })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  test.skipIf(!darwin)("is `sandbox-exec -f <profile>` on macOS, and the profile closes the credential folders and the server's port", () => {
    const home = path.join(realpathSync(os.tmpdir()), `molly-fmt-home-${process.pid}-mac`)
    try {
      const plan = ProcessSandbox.confine({ ...options, platform: "darwin", env: { ...process.env, MOLLY_HOME: home }, home })
      expect(plan.kind).toBe("sandboxed")
      if (plan.kind !== "sandboxed") return
      expect(plan.command).toBe("/usr/bin/sandbox-exec")
      expect(plan.args.slice(0, 1)).toEqual(["-f"])
      expect(plan.args.slice(2)).toEqual(["/bin/echo", "hi"])
      const profile = readFileSync(plan.args[1], "utf8")
      expect(profile).toContain(`(deny file-read* (subpath "${path.join(home, ".ssh")}"))`)
      expect(profile).toContain("(deny file-write*)")
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  test("passes on PATH and a few variables, never the server's secrets", () => {
    const env = ProcessSandbox.minimalEnv(
      { PATH: "/opt/node/bin:/usr/bin", HOME: "/h", LANG: "en_US.UTF-8", OPENCODE_SERVER_PASSWORD: "p", OPENAI_API_KEY: "k", AWS_SECRET_ACCESS_KEY: "s" },
      { BUN_BE_BUN: "1" },
    )
    expect(env).toEqual({ PATH: "/opt/node/bin:/usr/bin", HOME: "/h", LANG: "en_US.UTF-8", BUN_BE_BUN: "1" })
    expect(ProcessSandbox.minimalEnv({}).PATH).toBe("/usr/bin:/bin:/usr/sbin:/sbin")
  })
})
