import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { EnvironmentsConfig as Config } from "@opencode/core/plugin/molly/environments-config"
import { Effect } from "effect"

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-environments-config-")))
const home = path.join(root, "home")
const mollyHome = path.join(root, "molly-home")
const dev = path.join(home, "dev")
const api = path.join(dev, "api")
const web = path.join(dev, "web")
const plain = path.join(dev, "plain")
const solo = path.join(dev, "solo")
const apiSub = path.join(api, "packages", "core")
const outside = path.join(root, "outside")
const aFile = path.join(dev, "readme.txt")
const link = path.join(dev, "api-link")

const context: Config.Context = { home, mollyHome, probe: Config.diskProbe }

beforeAll(() => {
  for (const dir of [home, mollyHome, api, web, plain, solo, apiSub, outside]) mkdirSync(dir, { recursive: true })
  mkdirSync(path.join(api, ".git"))
  // A linked worktree or a submodule has a `.git` file, not a directory.
  writeFileSync(path.join(web, ".git"), "gitdir: ../api/.git/worktrees/web\n")
  writeFileSync(aFile, "x")
  symlinkSync(api, link)
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const input = (name: string, cwd: string, extra: Partial<Config.Input> = {}): Config.Input => ({
  name,
  target: { kind: "local", cwd, additionalFolders: [], folderSettings: {} },
  settings: { worktree: false },
  ...extra,
})

const withTarget = (cwd: string, target: Partial<Config.Input["target"]> = {}, name = "Env"): Config.Input =>
  input(name, cwd, { target: { kind: "local", cwd, additionalFolders: [], folderSettings: {}, ...target } })

const refused = (result: Config.Result<unknown>) => {
  if (result.ok) throw new Error("expected a refusal")
  return result.message
}

const accepted = <T>(result: Config.Result<T>): T => {
  if (!result.ok) throw new Error(`expected it to be accepted: ${result.message}`)
  return result.value
}

const environment = (id: string, name: string, lastUsedAt = 0, cwd = plain): Config.Environment => ({
  id,
  name,
  createdAt: 1,
  lastUsedAt,
  target: { kind: "local", cwd, additionalFolders: [], folderSettings: {} },
  settings: { worktree: false },
})

describe("parse and render", () => {
  test("no file and a blank file are an empty file", () => {
    expect(Config.parse(undefined)).toEqual({ ok: true, value: Config.empty })
    expect(Config.parse("  \n")).toEqual({ ok: true, value: Config.empty })
  })

  test("reads every field, expands ~ and keeps the list as written", () => {
    const text = JSON.stringify({
      version: 1,
      branchPrefix: "work",
      builtIns: { local: { settings: { worktree: true, agent: "molly" } } },
      environments: [
        {
          id: "a",
          name: " API ",
          createdAt: 10,
          lastUsedAt: 20,
          target: {
            kind: "local",
            cwd: "~/dev/api",
            additionalFolders: ["~/dev/web"],
            folderSettings: { "~/dev/web": { worktree: true, branch: "feat/x" } },
          },
          settings: { model: { providerID: "claude-agent", id: "opus" }, variant: "high", worktree: false },
        },
      ],
    })
    const parsed = Config.parse(text, home)
    expect(parsed).toEqual({
      ok: true,
      value: {
        version: 1,
        branchPrefix: "work",
        builtIns: { local: { settings: { agent: "molly", worktree: true } } },
        environments: [
          {
            id: "a",
            name: "API",
            createdAt: 10,
            lastUsedAt: 20,
            target: { kind: "local", cwd: api, additionalFolders: [web], folderSettings: { [web]: { worktree: true, branch: "feat/x" } } },
            settings: { model: { providerID: "claude-agent", id: "opus" }, variant: "high", worktree: false },
          },
        ],
      },
    })
  })

  test("renders what it parses, the same way twice", () => {
    const file: Config.File = { version: 1, branchPrefix: "work", environments: [environment("a", "API", 5, api)] }
    const text = Config.render(file)
    expect(text.endsWith("\n")).toBe(true)
    expect(JSON.parse(text)).toEqual({ version: 1, branchPrefix: "work", environments: file.environments })
    const again = Config.parse(text, home)
    expect(again).toEqual({ ok: true, value: file })
    expect(Config.render((again as { value: Config.File }).value)).toBe(text)
  })

  test.each([
    ["not json", "{nope", /Not valid JSON/],
    ["an array", "[]", /JSON object/],
    ["a newer version", '{"version":2,"environments":[]}', /Version 2/],
    ["environments that is not a list", '{"environments":{}}', /must be a list/],
    ["a branch prefix git refuses", '{"branchPrefix":"a b"}', /branchPrefix/],
    ["a non-local target", '{"environments":[{"id":"a","name":"x","target":{"kind":"ssh","cwd":"/x"}}]}', /only a "local" target/],
    ["a relative cwd", '{"environments":[{"id":"a","name":"x","target":{"kind":"local","cwd":"x/y"}}]}', /absolute/],
    ["no id", '{"environments":[{"name":"x","target":{"kind":"local","cwd":"/x"}}]}', /no id/],
    ["a model with no id", '{"environments":[{"id":"a","name":"x","target":{"kind":"local","cwd":"/x"},"settings":{"model":{"providerID":"p"}}}]}', /model/],
    [
      "the same id twice",
      '{"environments":[{"id":"a","name":"x","target":{"kind":"local","cwd":"/x"}},{"id":"a","name":"y","target":{"kind":"local","cwd":"/y"}}]}',
      /Two environments/,
    ],
  ])("refuses %s", (_label, text, message) => {
    const parsed = Config.parse(text, home)
    expect(parsed.ok).toBe(false)
    expect(refused(parsed)).toMatch(message)
  })

  test("a missing worktree setting reads as false, a missing time as 0", () => {
    const parsed = accepted(
      Config.parse('{"environments":[{"id":"a","name":"x","target":{"kind":"local","cwd":"/x"}}]}', home),
    )
    expect(parsed.environments[0]).toMatchObject({ createdAt: 0, lastUsedAt: 0, settings: { worktree: false } })
  })
})

describe("view", () => {
  test("lists the newest use first, then by name, and never lists Local", () => {
    const file: Config.File = {
      version: 1,
      environments: [environment("1", "beta", 5), environment("2", "Alpha", 5), environment("3", "zeta", 9), environment("4", "old", 0)],
    }
    expect(Config.view(file).environments.map((item) => item.name)).toEqual(["zeta", "Alpha", "beta", "old"])
  })

  test("Local comes with defaults, or with the file's settings", () => {
    expect(Config.view(Config.empty)).toMatchObject({
      local: { id: "local", name: "Local", settings: { worktree: false } },
      branchPrefix: "molly",
      environments: [],
    })
    expect(Config.view(Config.withLocal(Config.empty, { worktree: true, agent: "scout" })).local.settings).toEqual({ worktree: true, agent: "scout" })
    expect(Config.view({ version: 1, branchPrefix: "work", environments: [] }).branchPrefix).toBe("work")
  })

  test("carries the error of a damaged file", () => {
    expect(Config.view(Config.empty, "broken")).toMatchObject({ error: "broken", environments: [] })
  })
})

describe("validate: the name", () => {
  const file: Config.File = { version: 1, environments: [environment("a", "Backend")] }

  test("is trimmed and may not be empty", () => {
    expect(accepted(Config.validate(input("  Docs  ", plain), file, context)).name).toBe("Docs")
    expect(refused(Config.validate(input("   ", plain), file, context))).toMatch(/name/)
  })

  test("is at most 80 characters", () => {
    expect(Config.validate(input("x".repeat(80), plain), file, context).ok).toBe(true)
    expect(refused(Config.validate(input("x".repeat(81), plain), file, context))).toMatch(/80/)
  })

  test("is unique, ignoring case, and never Local", () => {
    expect(refused(Config.validate(input("backend", plain), file, context))).toMatch(/already called "Backend"/)
    expect(refused(Config.validate(input("LOCAL", plain), file, context))).toMatch(/built-in/)
    expect(refused(Config.validate(input("local ", plain), file, context))).toMatch(/built-in/)
  })

  test("the environment being replaced keeps its own name", () => {
    expect(accepted(Config.validate({ ...input("backend", plain), id: "a" }, file, context)).name).toBe("backend")
  })
})

describe("validate: identity", () => {
  test("a new environment gets a random id and the clock's times", () => {
    const first = accepted(Config.validate(input("One", plain), Config.empty, context, { now: 1234 }))
    const second = accepted(Config.validate(input("Two", plain), Config.empty, context))
    expect(first.id).not.toBe(second.id)
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(first).toMatchObject({ createdAt: 1234, lastUsedAt: 1234 })
  })

  test("replacing keeps the id and the times", () => {
    const file: Config.File = { version: 1, environments: [{ ...environment("a", "Backend", 77), createdAt: 11 }] }
    const replaced = accepted(Config.validate({ ...input("Backend 2", web), id: "a" }, file, context, { now: 999 }))
    expect(replaced).toMatchObject({ id: "a", name: "Backend 2", createdAt: 11, lastUsedAt: 77 })
  })

  test("an id that is not in the file, and local, are refused", () => {
    expect(refused(Config.validate({ ...input("X", plain), id: "nope" }, Config.empty, context))).toMatch(/no environment/)
    expect(refused(Config.validate({ ...input("X", plain), id: "local" }, Config.empty, context))).toMatch(/Local/)
  })
})

describe("validate: folders", () => {
  test("paths are expanded (~), made absolute and normalized", () => {
    const saved = accepted(Config.validate(withTarget("~/dev/api/", { additionalFolders: ["~/dev//web"] }), Config.empty, context))
    expect(saved.target).toMatchObject({ cwd: api, additionalFolders: [web] })
  })

  test("a relative path is refused", () => {
    expect(refused(Config.validate(withTarget("dev/api"), Config.empty, context))).toMatch(/absolute/)
    expect(refused(Config.validate(withTarget(api, { additionalFolders: ["web"] }), Config.empty, context))).toMatch(/absolute/)
  })

  test("a folder that is not there, or is a file, is refused", () => {
    expect(refused(Config.validate(withTarget(path.join(dev, "gone")), Config.empty, context))).toMatch(/not a folder/)
    expect(refused(Config.validate(withTarget(aFile), Config.empty, context))).toMatch(/not a folder/)
    expect(refused(Config.validate(withTarget(api, { additionalFolders: [path.join(dev, "gone")] }), Config.empty, context))).toMatch(/not a folder/)
  })

  test("a folder listed twice, or the working folder again, is refused", () => {
    expect(refused(Config.validate(withTarget(api, { additionalFolders: [web, web] }), Config.empty, context))).toMatch(/listed twice/)
    expect(refused(Config.validate(withTarget(api, { additionalFolders: [api] }), Config.empty, context))).toMatch(/working folder already/)
  })

  test("a symlink to a folder of the set is that folder", () => {
    expect(refused(Config.validate(withTarget(api, { additionalFolders: [link] }), Config.empty, context))).toMatch(/working folder already/)
  })

  test("a folder inside another of the set, or holding it, is refused", () => {
    expect(refused(Config.validate(withTarget(api, { additionalFolders: [apiSub] }), Config.empty, context))).toMatch(/inside/)
    expect(refused(Config.validate(withTarget(apiSub, { additionalFolders: [api] }), Config.empty, context))).toMatch(/inside|holds/)
    expect(refused(Config.validate(withTarget(plain, { additionalFolders: [web, apiSub, api] }), Config.empty, context))).toMatch(/holds/)
    expect(Config.validate(withTarget(api, { additionalFolders: [web, plain, solo] }), Config.empty, context).ok).toBe(true)
  })

  test("the home folder, a folder holding it and the root are refused", () => {
    expect(refused(Config.validate(withTarget(home), Config.empty, context))).toMatch(/home folder/)
    expect(refused(Config.validate(withTarget(root), Config.empty, context))).toMatch(/home folder/)
    expect(refused(Config.validate(withTarget(path.parse(root).root), Config.empty, context))).toMatch(/root folder/)
    expect(refused(Config.validate(withTarget(api, { additionalFolders: [home] }), Config.empty, context))).toMatch(/home folder/)
  })

  test("molly's own data folder, and anything inside it, is refused", () => {
    mkdirSync(path.join(mollyHome, "routing"), { recursive: true })
    expect(refused(Config.validate(withTarget(mollyHome), Config.empty, context))).toMatch(/data folder/)
    expect(refused(Config.validate(withTarget(path.join(mollyHome, "routing")), Config.empty, context))).toMatch(/data folder/)
    expect(refused(Config.validate(withTarget(api, { additionalFolders: [path.join(mollyHome, "routing")] }), Config.empty, context))).toMatch(/data folder/)
  })

  test("system folders and the places that hold settings, credentials and launch agents are refused as extra folders", () => {
    const agents = path.join(home, "Library", "LaunchAgents")
    const ssh = path.join(home, ".ssh")
    const local = path.join(home, ".local", "bin")
    for (const dir of [agents, ssh, local]) mkdirSync(dir, { recursive: true })

    for (const folder of [agents, path.join(home, "Library"), ssh, local, path.join(home, ".config")]) {
      mkdirSync(folder, { recursive: true })
      expect(refused(Config.validate(withTarget(api, { additionalFolders: [folder] }), Config.empty, context)), folder).toMatch(/cannot write there/)
    }
    // A folder that holds one of them is the home folder, refused as such; /usr and /etc are system.
    expect(refused(Config.validate(withTarget(api, { additionalFolders: ["/usr/local"] }), Config.empty, context))).toMatch(/cannot write there|not a folder/)
    expect(refused(Config.validate(withTarget(api, { additionalFolders: ["/etc"] }), Config.empty, context))).toMatch(/cannot write there/)
  })

  test("closed by default: any dot folder of the home folder, Applications, bin, a folder in PATH and its parents are refused as extra folders", () => {
    const dirs = [".opencode", ".agents", ".bun/bin", ".cargo/bin", ".nvm", ".vscode", ".codex", ".password-store", ".brand-new-tool", "Applications", "bin", "dev/.hidden"]
    for (const name of dirs) {
      const folder = path.join(home, name)
      mkdirSync(folder, { recursive: true })
      expect(refused(Config.validate(withTarget(api, { additionalFolders: [folder] }), Config.empty, context)), name).toMatch(/cannot write there/)
    }

    const tools = path.join(dev, "tools", "bin")
    mkdirSync(tools, { recursive: true })
    const onPath: Config.Context = { ...context, env: { PATH: `${tools}:/usr/bin` } }
    for (const folder of [tools, path.dirname(tools)])
      expect(refused(Config.validate(withTarget(api, { additionalFolders: [folder] }), Config.empty, onPath)), folder).toMatch(/PATH/)
    expect(Config.validate(withTarget(api, { additionalFolders: [tools] }), Config.empty, { ...context, env: { PATH: "/usr/bin" } }).ok).toBe(true)

    for (const system of ["/Users/Shared", "/cores", "/dev"]) expect(refused(Config.validate(withTarget(api, { additionalFolders: [system] }), Config.empty, context)), system).toMatch(/cannot write there|not a folder/)
  })

  test("the main folder is the session's own workspace: only the extra folders are held to the places rule", () => {
    const library = path.join(home, "Library", "Projects")
    mkdirSync(library, { recursive: true })
    expect(Config.validate(withTarget(library), Config.empty, context).ok).toBe(true)
  })

  test("a folder outside the home folder is fine", () => {
    expect(Config.validate(withTarget(outside), Config.empty, context).ok).toBe(true)
  })
})

describe("validate: two folders of one repository", () => {
  const sameRepository = (shared: string[]): Config.Context => ({
    ...context,
    probe: { ...Config.diskProbe, repository: (folder) => (shared.includes(folder) ? "/repo/.git" : `${folder}/.git`) },
  })

  test("two folders that run in a worktree and share a repository are refused, the way they could never start", () => {
    const both = { ...withTarget(api, { additionalFolders: [web], folderSettings: { [web]: { worktree: true } } }), settings: { worktree: true } }

    const message = refused(Config.validate(both, Config.empty, sameRepository([api, web])))
    expect(message).toMatch(/same repository/)
    expect(message).toContain(api)
    expect(message).toContain(web)
  })

  test("one of them without a worktree, or two repositories, is fine", () => {
    const one = { ...withTarget(api, { additionalFolders: [web], folderSettings: { [web]: { worktree: true } } }), settings: { worktree: false } }
    expect(Config.validate(one, Config.empty, sameRepository([api, web])).ok).toBe(true)

    const two = { ...withTarget(api, { additionalFolders: [web], folderSettings: { [web]: { worktree: true } } }), settings: { worktree: true } }
    expect(Config.validate(two, Config.empty, sameRepository([])).ok).toBe(true)
  })
})

describe("validate: per-folder settings and worktrees", () => {
  test("folder settings are for the folders of the set only, and ~ keys are normalized", () => {
    const saved = accepted(
      Config.validate(
        withTarget(api, { additionalFolders: [web], folderSettings: { "~/dev/web": { worktree: true, branch: " feat/x " }, [api]: { branch: "main-2" } } }),
        Config.empty,
        context,
      ),
    )
    expect(saved.target).toMatchObject({ folderSettings: { [web]: { worktree: true, branch: "feat/x" }, [api]: { branch: "main-2" } } })
    expect(refused(Config.validate(withTarget(api, { folderSettings: { [plain]: { worktree: false } } }), Config.empty, context))).toMatch(/not one of the environment's folders/)
  })

  test("a folder's branch must be a valid git branch name", () => {
    expect(refused(Config.validate(withTarget(api, { folderSettings: { [api]: { branch: "a b" } } }), Config.empty, context))).toMatch(/space/)
    expect(refused(Config.validate(withTarget(api, { folderSettings: { [api]: { branch: "x.lock" } } }), Config.empty, context))).toMatch(/\.lock/)
  })

  test("worktree: true needs a git repository, a .git directory or a .git file", () => {
    const worktree = { worktree: true }
    expect(Config.validate(withTarget(api), Config.empty, { ...context }).ok).toBe(true)
    expect(Config.validate({ ...withTarget(api), settings: worktree }, Config.empty, context).ok).toBe(true)
    expect(Config.validate({ ...withTarget(web), settings: worktree }, Config.empty, context).ok).toBe(true)
    expect(refused(Config.validate({ ...withTarget(plain), settings: worktree }, Config.empty, context))).toMatch(/not a git repository/)
    expect(refused(Config.validate(withTarget(api, { additionalFolders: [plain], folderSettings: { [plain]: { worktree: true } } }), Config.empty, context))).toMatch(
      /not a git repository/,
    )
    expect(Config.validate(withTarget(plain, { additionalFolders: [web], folderSettings: { [web]: { worktree: true } } }), Config.empty, context).ok).toBe(true)
  })

  test("a folder that is not a repository may keep worktree false", () => {
    expect(Config.validate(withTarget(plain, { folderSettings: { [plain]: { worktree: false } } }), Config.empty, context).ok).toBe(true)
  })
})

describe("validate: settings", () => {
  test("the branch is checked as a git branch name and trimmed", () => {
    expect(accepted(Config.validate({ ...withTarget(api), settings: { worktree: true, branch: " fix/it " } }, Config.empty, context)).settings.branch).toBe("fix/it")
    expect(refused(Config.validate({ ...withTarget(api), settings: { worktree: true, branch: "-x" } }, Config.empty, context))).toMatch(/starts with/)
  })

  test("blank agent and variant are dropped, an incomplete model is refused", () => {
    const saved = accepted(
      Config.validate({ ...withTarget(api), settings: { worktree: false, agent: " ", variant: " high ", model: { providerID: "claude-agent", id: "opus" } } }, Config.empty, context),
    )
    expect(saved.settings).toEqual({ model: { providerID: "claude-agent", id: "opus" }, variant: "high", worktree: false })
    expect(refused(Config.validate({ ...withTarget(api), settings: { worktree: false, model: { providerID: "x", id: " " } } }, Config.empty, context))).toMatch(/model/)
  })

  test("Local's settings take the same checks", () => {
    expect(refused(Config.cleanSettings({ worktree: true, branch: "a..b" }))).toMatch(/\.\./)
    expect(accepted(Config.cleanSettings({ worktree: true, branch: "x", agent: " scout " }))).toEqual({ worktree: true, branch: "x", agent: "scout" })
  })
})

describe("edits and names", () => {
  test("adds, replaces, removes and touches", () => {
    const one = environment("1", "One", 1)
    const two = environment("2", "Two", 2)
    let file = Config.withEnvironment(Config.withEnvironment(Config.empty, one), two)
    expect(file.environments.map((item) => item.id)).toEqual(["1", "2"])
    file = Config.withEnvironment(file, { ...one, name: "Uno" })
    expect(file.environments.map((item) => item.name)).toEqual(["Uno", "Two"])
    file = Config.touched(file, "2", 50)
    expect(file.environments[1]!.lastUsedAt).toBe(50)
    expect(Config.touched(file, "nope", 60)).toEqual(file)
    expect(Config.without(file, "1").environments.map((item) => item.id)).toEqual(["2"])
  })

  test("a taken name gets (imported), then (imported 2), then (imported 3)", () => {
    const taken = new Set(["local", "api"])
    expect(Config.uniqueName("API", taken)).toBe("API (imported)")
    taken.add("api (imported)")
    expect(Config.uniqueName("API", taken)).toBe("API (imported 2)")
    taken.add("api (imported 2)")
    expect(Config.uniqueName("api", taken)).toBe("api (imported 3)")
    expect(Config.uniqueName("Local", taken)).toBe("Local (imported)")
    expect(Config.uniqueName("Free", taken)).toBe("Free")
  })

  test("a long name still fits in 80 characters with the suffix", () => {
    const long = "x".repeat(90)
    const taken = new Set(["x".repeat(80)])
    const name = Config.uniqueName(long, taken)
    expect(name.length).toBeLessThanOrEqual(80)
    expect(name.endsWith(" (imported)")).toBe(true)
  })
})

describe("the file on disk", () => {
  const fresh = () => path.join(mkdtempSync(path.join(root, "case-")), "environments.json")

  const save = (file: string, name: string, cwd: string) =>
    Config.update(file, (current) => {
      const checked = Config.validate(input(name, cwd), current, context)
      return checked.ok ? { ok: true, value: { file: Config.withEnvironment(current, checked.value), value: checked.value } } : checked
    })

  test("a missing file reads as empty, and an update that changes nothing creates nothing", async () => {
    const file = fresh()
    expect(Config.load(file, home).file).toEqual({ ok: true, value: Config.empty })
    const result = await Effect.runPromise(Config.update(file, (current) => ({ ok: true, value: { file: Config.without(current, "nope"), value: 1 } })))
    expect(result).toEqual({ ok: true, value: 1 })
    expect(existsSync(file)).toBe(false)
  })

  test("saves create the file, and an update reads what was written before it", async () => {
    const file = fresh()
    await Effect.runPromise(save(file, "One", api))
    await Effect.runPromise(save(file, "Two", web))
    const loaded = Config.load(file, home).file
    expect(loaded.ok && loaded.value.environments.map((item) => item.name)).toEqual(["One", "Two"])
  })

  test("many writes at once do not lose each other, and leave no temporary file", async () => {
    const file = fresh()
    const names = Array.from({ length: 25 }, (_, index) => `Env ${index}`)
    const results = await Effect.runPromise(Effect.all(names.map((name) => save(file, name, plain)), { concurrency: "unbounded" }))
    expect(results.every((result) => result.ok)).toBe(true)
    const loaded = Config.load(file, home).file
    expect(loaded.ok && loaded.value.environments.map((item) => item.name).toSorted()).toEqual(names.toSorted())
    expect(readdirSync(path.dirname(file))).toEqual(["environments.json"])
  })

  test("a damaged file is reported and never overwritten", async () => {
    const file = fresh()
    const broken = '{ "environments": [ {"id": "a", "name": "kept", "target": { "kind": "local" '
    writeFileSync(file, broken)
    const loaded = Config.load(file, home).file
    expect(loaded.ok).toBe(false)
    expect(refused(loaded)).toContain(file)

    const result = await Effect.runPromise(save(file, "New", api))
    expect(refused(result)).toMatch(/Fix the file by hand/)
    expect(readFileSync(file, "utf8")).toBe(broken)

    const local = await Effect.runPromise(Config.update(file, (current) => ({ ok: true, value: { file: Config.withLocal(current, { worktree: true }), value: 1 } })))
    expect(local.ok).toBe(false)
    expect(readFileSync(file, "utf8")).toBe(broken)
  })

  test("a file with an environment this molly cannot read is damaged too, not partly read", () => {
    const file = fresh()
    const text = JSON.stringify({ environments: [{ id: "a", name: "ok", target: { kind: "local", cwd: api } }, { id: "b", name: "cloud", target: { kind: "cloud" } }] })
    writeFileSync(file, text)
    expect(Config.load(file, home).file.ok).toBe(false)
  })

  test("a folder where the file should be is damaged, not a crash", () => {
    const file = fresh()
    mkdirSync(file)
    expect(refused(Config.load(file, home).file)).toContain("regular file")
  })

  test("the file written is the file read, with the built-in settings", async () => {
    const file = fresh()
    await Effect.runPromise(Config.update(file, (current) => ({ ok: true, value: { file: Config.withLocal(current, { worktree: true, agent: "scout" }), value: 1 } })))
    const loaded = accepted(Config.load(file, home).file)
    expect(Config.localOf(loaded).settings).toEqual({ worktree: true, agent: "scout" })
    expect(JSON.parse(readFileSync(file, "utf8")).version).toBe(1)
  })
})
