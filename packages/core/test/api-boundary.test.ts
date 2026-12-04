/**
 * The API boundary (docs/molly/security-boundary.md): the credential of molly's server is in no environment that a shell
 * or a terminal gets. The server process holds it here on purpose, to show that nothing is inherited.
 */
import { afterAll, beforeAll, expect } from "bun:test"
import { Effect } from "effect"
import fs from "node:fs/promises"
import path from "node:path"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Config } from "@opencode/core/config"
import { Environment } from "@opencode/core/environment/index"
import { Location } from "@opencode/core/location"
import { PersistentPty } from "@opencode/core/persistent-pty"
import { Pty } from "@opencode/core/pty"
import { Shell } from "@opencode/core/shell"
import { Global } from "@opencode/util/global"
import { hostEnvironmentLayer } from "./fixture/environment"
import { tempGlobalLayer } from "./fixture/global"
import { tempLocationLayer } from "./fixture/location"
import { disabledPersistentPtyLayer } from "./fixture/persistent-pty"
import { tmpdirScoped } from "./fixture/tmpdir"
import { it } from "./lib/effect"

const SECRET = "launch-secret-for-the-boundary-test"
const NAMES = ["OPENCODE_PASSWORD", "OPENCODE_SERVER_PASSWORD", "OPENCODE_SERVER_USERNAME"]
const saved: Record<string, string | undefined> = {}

beforeAll(() => {
  for (const name of NAMES) {
    saved[name] = process.env[name]
    process.env[name] = SECRET
  }
})

afterAll(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

const leaks = (text: string) => NAMES.filter((name) => text.includes(name)).concat(text.includes(SECRET) ? ["value"] : [])

it.live("a shell command does not get the server's credential, from the host or from a hook that puts it back", () =>
  Effect.gen(function* () {
    const shell = yield* Shell.Service
    const sync = yield* shell.create(
      { shell: "/bin/sh", command: "env", timeout: 0 },
      (invocation) =>
        Effect.sync(() => {
          invocation.env.OPENCODE_SERVER_PASSWORD = "put-back-by-a-hook"
          invocation.env.KEEP_ME = "1"
        }),
    )
    const result = yield* shell.result(sync)
    const output = result.capture?.output ?? ""
    expect(output).toContain("KEEP_ME=1")
    expect(leaks(output)).toEqual([])
    expect(output).not.toContain("put-back-by-a-hook")
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(Shell.node, [
        Location.node.replace(tempLocationLayer),
        Global.node.replace(tempGlobalLayer),
        Config.node.replace(Config.testLayer()),
        Environment.node.replace(hostEnvironmentLayer),
        PersistentPty.node.replace(disabledPersistentPtyLayer),
      ]),
    ),
  ),
)

it.live("a terminal does not get the server's credential, even when the request names it", () =>
  Effect.gen(function* () {
    const tmp = yield* tmpdirScoped()
    const file = path.join(tmp.path, "env.txt")
    const pty = yield* Pty.Service
    const info = yield* pty.create({
      command: "/bin/sh",
      args: ["-c", `env > ${file}`],
      env: { OPENCODE_PASSWORD: "named-in-the-request", KEEP_ME: "1" },
    })
    const deadline = Date.now() + 10_000
    let output = ""
    while (Date.now() < deadline) {
      output = yield* Effect.promise(() => fs.readFile(file, "utf8").catch(() => ""))
      if (output.includes("KEEP_ME=1")) break
      yield* Effect.promise(() => Bun.sleep(25))
    }
    yield* pty.remove(info.id).pipe(Effect.ignore)
    expect(output).toContain("KEEP_ME=1")
    expect(leaks(output)).toEqual([])
    expect(output).not.toContain("named-in-the-request")
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(Pty.node, [
        Location.node.replace(tempLocationLayer),
        Environment.node.replace(hostEnvironmentLayer),
      ]),
    ),
  ),
)
