import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Environment } from "@opencode/core/environment/index"
import { Location } from "@opencode/core/location"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { LinksPlugin } from "@opencode/core/plugin/molly/links"
import { LinksConfig } from "@opencode/core/plugin/molly/links-config"
import { AbsolutePath } from "@opencode/core/schema"
import { Effect } from "effect"
import { testEffect } from "../../lib/effect"
import { PluginTestLayer } from "../fixture"

const it = testEffect(PluginTestLayer)

// Everything below lives in a throwaway MOLLY_HOME, never the real one.
const saved = process.env.MOLLY_HOME
const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-home-guard-")))
const home = path.join(root, "home")
beforeAll(() => {
  process.env.MOLLY_HOME = home
  mkdirSync(path.join(home, "routing"), { recursive: true })
  mkdirSync(path.join(home, "team"), { recursive: true })
  writeFileSync(path.join(home, "routing", "settings.json"), "{}")
})
afterAll(() => {
  if (saved === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = saved
  rmSync(root, { recursive: true, force: true })
})

/** What the page and the engines read to decide a model, a cap or an approval: none of it may be written by an agent. */
const FILES = [
  "routing/settings.json",
  "routing/ledger.jsonl",
  "team/slots.json",
  "sandbox/config.json",
  "judge/settings.json",
  "judge/trust.json",
  "links/trust.json",
  "profiles/trust.json",
  "learned/skills/new.md",
  "board/ideas.json",
  "git/prs.json",
  "anything-else.txt",
]

describe("protectedStore: the whole of $MOLLY_HOME", () => {
  const env = { MOLLY_HOME: home }
  const work = path.join(root, "project")

  test("every file in it, written as an absolute path, a glob, or a new file", () => {
    for (const file of FILES) {
      expect(`${file}: ${LinksConfig.protectedStore(path.join(home, file), work, env)}`).toBe(`${file}: ${home}`)
    }
    expect(LinksConfig.protectedStore(`${home}/routing/*`, work, env)).toBe(home)
    expect(LinksConfig.protectedStore(`${home}/**`, work, env)).toBe(home)
  })

  test("not the project, a sibling of the home, or a directory that only starts with the same letters", () => {
    for (const other of [path.join(work, "src/a.ts"), path.join(root, "home-evil/routing/settings.json"), path.join(root, "homeless"), "src/own.ts"])
      expect(LinksConfig.protectedStore(other, work, env)).toBeUndefined()
  })

  test("a relative path is read from the directory the session is in, after a cd too", () => {
    expect(LinksConfig.protectedStore("routing/settings.json", home, env)).toBe(home)
    expect(LinksConfig.protectedStore("../home/routing/settings.json", work, env)).toBe(home)
    expect(LinksConfig.protectedStore("../../home/team/slots.json", path.join(work, "sub"), env)).toBe(home)
    expect(LinksConfig.protectedStore("../../routing/settings.json", path.join(home, "team", "deep"), env)).toBe(home)
    // The same words, from a directory where they lead elsewhere, are not the home.
    expect(LinksConfig.protectedStore("routing/settings.json", work, env)).toBeUndefined()
  })

  test("`~` is the user's home: a MOLLY_HOME under it is reached by that spelling", () => {
    const named = { MOLLY_HOME: "~/.molly-home-guard-test" }

    expect(LinksConfig.protectedStore("~/.molly-home-guard-test/routing/settings.json", work, named)).toBe(path.join(os.homedir(), ".molly-home-guard-test"))
    expect(LinksConfig.protectedStore(path.join(os.homedir(), ".molly-home-guard-test/team/slots.json"), work, named)).toBeDefined()
    expect(LinksConfig.protectedStore("~/other/routing/settings.json", work, named)).toBeUndefined()
  })

  test("through a symlink, whichever end it is on", () => {
    const alias = path.join(root, "alias-to-home")
    const project = path.join(root, "project-with-links")
    mkdirSync(project, { recursive: true })
    symlinkSync(home, alias)
    // A file in the project that is a link to a file in the home, and a link to the home's folder.
    symlinkSync(path.join(home, "routing", "settings.json"), path.join(project, "caps.json"))
    symlinkSync(path.join(home, "team"), path.join(project, "team-link"))

    expect(LinksConfig.protectedStore(path.join(alias, "routing/settings.json"), work, env)).toBe(home)
    expect(LinksConfig.protectedStore(path.join(alias, "team/new.json"), work, env)).toBe(home)
    expect(LinksConfig.protectedStore("caps.json", project, env)).toBe(home)
    expect(LinksConfig.protectedStore("team-link/slots.json", project, env)).toBe(home)
    expect(LinksConfig.protectedStore(path.join(project, "team-link", "slots.json"), work, env)).toBe(home)

    // The home itself reached through a link: where it really is, not where the link sits, is what counts.
    const linkedHome = { MOLLY_HOME: alias }
    expect(LinksConfig.protectedStore(path.join(home, "routing/settings.json"), work, linkedHome)).toBe(alias)
    expect(LinksConfig.protectedStore(path.join(alias, "routing/settings.json"), work, linkedHome)).toBe(alias)

    rmSync(alias, { force: true })
    rmSync(project, { recursive: true, force: true })
  })
})

// The links plugin owns the guard on every file tool: edit, write, patch and the generate tools all ask the `edit`
// permission, and it is answered before the sandbox or the agent's own rules, so it holds with the sandbox off.
const start = Effect.gen(function* () {
  const plugins = yield* Plugin.Service
  const location = yield* Location.Service
  const hooks = yield* PluginHooks.Service
  yield* LinksPlugin.Plugin.effect(yield* PluginHost.make(plugins, "test"))
  const environment = yield* Environment.Service
  const within = <A, E, R>(cwd: string, effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, Environment.CurrentWorkingDirectory, { absolute: AbsolutePath.make(cwd), environment })
  return { directory: location.directory as string, hooks, within }
})

type Evaluation = { action: string; resources: string[]; effect: "allow" | "ask" | "deny"; message?: string; source?: unknown; call?: string; sessionID: string }
const evaluation = (resources: string[], effect: Evaluation["effect"] = "allow", id = "call_1"): Evaluation => ({
  sessionID: "ses_home",
  action: "edit",
  resources,
  effect,
  source: { type: "tool", messageID: "msg_1", id },
  call: id,
})
const before = (tool: string, id: string) => ({ tool, id, codemode: false, sessionID: "ses_home", agent: "scout", messageID: "msg_1", input: {} })

describe("the file tools never write $MOLLY_HOME", () => {
  it.effect("edit, write and patch, whatever the agent's rules say", () =>
    Effect.gen(function* () {
      const { hooks } = yield* start

      for (const tool of ["edit", "write", "patch"]) {
        for (const rule of ["allow", "ask"] as const) {
          for (const file of ["routing/settings.json", "team/slots.json", "profiles/trust.json", "sandbox/config.json"]) {
            const id = `c_${tool}_${rule}`
            yield* hooks.trigger("tool", "execute.before", before(tool, id) as never)
            const event = evaluation([path.join(home, file)], rule, id)
            yield* hooks.trigger("permission", "evaluate", event as never)
            expect(`${tool} ${rule} ${file}: ${event.effect}`).toBe(`${tool} ${rule} ${file}: deny`)
            expect(event.message).toContain("Only you change it")
          }
        }
      }
    }),
  )

  it.effect("by a symlink, `~`, or a relative path from where the session cd'd to", () =>
    Effect.gen(function* () {
      const { directory, hooks, within } = yield* start
      const alias = path.join(directory, "home-alias")
      const sub = path.join(directory, "sub")
      mkdirSync(sub, { recursive: true })
      symlinkSync(home, alias)
      const verdict = (resource: string, cwd?: string) => {
        const event = evaluation([resource])
        const run = hooks.trigger("permission", "evaluate", event as never)
        return (cwd ? within(cwd, run) : run).pipe(Effect.map(() => event.effect))
      }

      expect(yield* verdict("home-alias/routing/settings.json")).toBe("deny")
      expect(yield* verdict(path.join(alias, "team/new.json"))).toBe("deny")
      expect(yield* verdict(path.relative(sub, path.join(home, "routing/settings.json")), sub)).toBe("deny")
      expect(yield* verdict("routing/settings.json", home)).toBe("deny")
      // The same words from the project's own directory are the project's.
      expect(yield* verdict("routing/settings.json")).toBe("allow")
      expect(yield* verdict("src/own.ts")).toBe("allow")

      rmSync(alias, { force: true })
      rmSync(sub, { recursive: true, force: true })
    }),
  )
})
