import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { ProjectsConfig as Config } from "@opencode/core/plugin/molly/projects-config"
import { Effect } from "effect"

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-projects-config-")))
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

const settings = (more: Partial<Config.Settings> = {}): Config.Settings => ({ additionalFolders: [], folderSettings: {}, worktree: false, ...more })

/** The arguments `validate` takes for a project whose main folder is `main`. */
const withTarget = (main: string, more: Partial<Config.Settings> = {}) => [settings(more), main] as const
const at = (main: string, more: Partial<Config.Settings> = {}) => [settings(more), main] as const

const validate = (args: readonly [Config.Settings, string], ctx: Config.Context = context) => Config.validate(args[0], args[1], ctx)

const refused = (result: Config.Result<unknown>) => {
  if (result.ok) throw new Error("expected a refusal")
  return result.message
}

const accepted = <T>(result: Config.Result<T>): T => {
  if (!result.ok) throw new Error(`expected it to be accepted: ${result.message}`)
  return result.value
}

describe("parse and render", () => {
  test("no file and a blank file are an empty file", () => {
    expect(Config.parse(undefined)).toEqual({ ok: true, value: Config.empty })
    expect(Config.parse("  \n")).toEqual({ ok: true, value: Config.empty })
  })

  test("reads every field and expands ~", () => {
    const text = JSON.stringify({
      version: 1,
      branchPrefix: "work",
      defaults: { worktree: true, model: { providerID: "claude-agent", id: "opus" }, variant: " high " },
      projects: {
        p1: {
          additionalFolders: ["~/dev/web"],
          folderSettings: { "~/dev/web": { worktree: true, branch: "feat/x" } },
          worktree: false,
          branch: " main-2 ",
          model: { providerID: "claude-agent", id: "opus" },
          variant: "high",
        },
      },
    })
    expect(Config.parse(text, home)).toEqual({
      ok: true,
      value: {
        version: 1,
        branchPrefix: "work",
        defaults: { worktree: true, model: { providerID: "claude-agent", id: "opus" }, variant: "high" },
        projects: {
          p1: {
            additionalFolders: [web],
            folderSettings: { [web]: { worktree: true, branch: "feat/x" } },
            worktree: false,
            branch: "main-2",
            model: { providerID: "claude-agent", id: "opus" },
            variant: "high",
          },
        },
      },
    })
  })

  test("renders what it parses, the same way twice", () => {
    const file: Config.File = { version: 1, branchPrefix: "work", defaults: { worktree: true }, projects: { p1: settings({ additionalFolders: [web] }) } }
    const text = Config.render(file)
    expect(text.endsWith("\n")).toBe(true)
    const again = Config.parse(text, home)
    expect(again).toEqual({ ok: true, value: file })
    expect(Config.render(accepted(again))).toBe(text)
  })

  test.each([
    ["not json", "{nope", /Not valid JSON/],
    ["an array", "[]", /JSON object/],
    ["a newer version", '{"version":2,"projects":{}}', /Version 2/],
    ["projects that is a list", '{"projects":[]}', /keyed by project id/],
    ["a branch prefix git refuses", '{"branchPrefix":"a b"}', /branchPrefix/],
    ["a relative folder", '{"projects":{"p":{"additionalFolders":["x/y"]}}}', /absolute/],
    ["a model with no id", '{"projects":{"p":{"model":{"providerID":"p"}}}}', /model/],
    ["defaults with a bad worktree", '{"defaults":{"worktree":"yes"}}', /defaults.worktree/],
  ])("refuses %s", (_label, text, message) => {
    expect(refused(Config.parse(text, home))).toMatch(message)
  })

  test("a missing worktree setting reads as false", () => {
    expect(accepted(Config.parse('{"projects":{"p":{}}}', home)).projects.p).toEqual(settings())
  })
})

describe("view", () => {
  const known: Config.Known[] = [
    { id: "b", canonical: "/b", name: "Bee" },
    { id: "a", canonical: "/a" },
    { id: "c", canonical: "/c" },
  ]

  test("lists the projects that have settings, in the registry's order, with their folder and name", () => {
    const file: Config.File = { version: 1, projects: { a: settings(), b: settings({ worktree: true }), gone: settings() } }
    expect(Config.view(file, known).projects).toEqual([
      { projectID: "b", directory: "/b", name: "Bee", settings: settings({ worktree: true }) },
      { projectID: "a", directory: "/a", settings: settings() },
    ])
  })

  test("defaults and the branch prefix come with fallbacks", () => {
    expect(Config.view(Config.empty, known)).toMatchObject({ defaults: { worktree: false }, branchPrefix: "molly", projects: [] })
    expect(Config.view(Config.withDefaults(Config.empty, { worktree: true, variant: "high" }), known).defaults).toEqual({ worktree: true, variant: "high" })
    expect(Config.view({ version: 1, branchPrefix: "work", projects: {} }, known).branchPrefix).toBe("work")
  })

  test("carries the error of a damaged file", () => {
    expect(Config.view(Config.empty, [], "broken")).toMatchObject({ error: "broken", projects: [] })
  })

  test("a project without settings starts from the defaults", () => {
    expect(Config.settingsOf({ worktree: true, variant: "high" })).toEqual(settings({ worktree: true, variant: "high" }))
  })
})

describe("validate: folders", () => {
  test("paths are expanded (~), made absolute and normalized", () => {
    const saved = accepted(validate(withTarget("~/dev/api/", { additionalFolders: ["~/dev//web"] }), context))
    expect(saved).toMatchObject({ additionalFolders: [web] })
  })

  test("a relative path is refused", () => {
    expect(refused(validate(withTarget("dev/api"), context))).toMatch(/absolute/)
    expect(refused(validate(withTarget(api, { additionalFolders: ["web"] }), context))).toMatch(/absolute/)
  })

  test("a folder that is not there, or is a file, is refused", () => {
    expect(refused(validate(withTarget(path.join(dev, "gone")), context))).toMatch(/not a folder/)
    expect(refused(validate(withTarget(aFile), context))).toMatch(/not a folder/)
    expect(refused(validate(withTarget(api, { additionalFolders: [path.join(dev, "gone")] }), context))).toMatch(/not a folder/)
  })

  test("a folder listed twice, or the working folder again, is refused", () => {
    expect(refused(validate(withTarget(api, { additionalFolders: [web, web] }), context))).toMatch(/listed twice/)
    expect(refused(validate(withTarget(api, { additionalFolders: [api] }), context))).toMatch(/main folder already/)
  })

  test("a symlink to a folder of the set is that folder", () => {
    expect(refused(validate(withTarget(api, { additionalFolders: [link] }), context))).toMatch(/main folder already/)
  })

  test("a folder inside another of the set, or holding it, is refused", () => {
    expect(refused(validate(withTarget(api, { additionalFolders: [apiSub] }), context))).toMatch(/inside/)
    expect(refused(validate(withTarget(apiSub, { additionalFolders: [api] }), context))).toMatch(/inside|holds/)
    expect(refused(validate(withTarget(plain, { additionalFolders: [web, apiSub, api] }), context))).toMatch(/holds/)
    expect(validate(withTarget(api, { additionalFolders: [web, plain, solo] }), context).ok).toBe(true)
  })

  test("the home folder, a folder holding it and the root are refused", () => {
    expect(refused(validate(withTarget(home), context))).toMatch(/home folder/)
    expect(refused(validate(withTarget(root), context))).toMatch(/home folder/)
    expect(refused(validate(withTarget(path.parse(root).root), context))).toMatch(/root folder/)
    expect(refused(validate(withTarget(api, { additionalFolders: [home] }), context))).toMatch(/home folder/)
  })

  test("molly's own data folder, and anything inside it, is refused", () => {
    mkdirSync(path.join(mollyHome, "routing"), { recursive: true })
    expect(refused(validate(withTarget(mollyHome), context))).toMatch(/data folder/)
    expect(refused(validate(withTarget(path.join(mollyHome, "routing")), context))).toMatch(/data folder/)
    expect(refused(validate(withTarget(api, { additionalFolders: [path.join(mollyHome, "routing")] }), context))).toMatch(/data folder/)
  })

  test("system folders and the places that hold settings, credentials and launch agents are refused as extra folders", () => {
    const agents = path.join(home, "Library", "LaunchAgents")
    const ssh = path.join(home, ".ssh")
    const local = path.join(home, ".local", "bin")
    for (const dir of [agents, ssh, local]) mkdirSync(dir, { recursive: true })

    for (const folder of [agents, path.join(home, "Library"), ssh, local, path.join(home, ".config")]) {
      mkdirSync(folder, { recursive: true })
      expect(refused(validate(withTarget(api, { additionalFolders: [folder] }), context)), folder).toMatch(/cannot write there/)
    }
    // A folder that holds one of them is the home folder, refused as such; /usr and /etc are system.
    expect(refused(validate(withTarget(api, { additionalFolders: ["/usr/local"] }), context))).toMatch(/cannot write there|not a folder/)
    expect(refused(validate(withTarget(api, { additionalFolders: ["/etc"] }), context))).toMatch(/cannot write there/)
  })

  test("closed by default: any dot folder of the home folder, Applications, bin, a folder in PATH and its parents are refused as extra folders", () => {
    const dirs = [".opencode", ".agents", ".bun/bin", ".cargo/bin", ".nvm", ".vscode", ".codex", ".password-store", ".brand-new-tool", "Applications", "bin", "dev/.hidden"]
    for (const name of dirs) {
      const folder = path.join(home, name)
      mkdirSync(folder, { recursive: true })
      expect(refused(validate(withTarget(api, { additionalFolders: [folder] }), context)), name).toMatch(/cannot write there/)
    }

    const tools = path.join(dev, "tools", "bin")
    mkdirSync(tools, { recursive: true })
    const onPath: Config.Context = { ...context, env: { PATH: `${tools}:/usr/bin` } }
    for (const folder of [tools, path.dirname(tools)])
      expect(refused(validate(withTarget(api, { additionalFolders: [folder] }), onPath)), folder).toMatch(/PATH/)
    expect(validate(withTarget(api, { additionalFolders: [tools] }), { ...context, env: { PATH: "/usr/bin" } }).ok).toBe(true)

    for (const system of ["/Users/Shared", "/cores", "/dev"]) expect(refused(validate(withTarget(api, { additionalFolders: [system] }), context)), system).toMatch(/cannot write there|not a folder/)
  })

  test("the main folder is the session's own workspace: only the extra folders are held to the places rule", () => {
    const library = path.join(home, "Library", "Projects")
    mkdirSync(library, { recursive: true })
    expect(validate(withTarget(library), context).ok).toBe(true)
  })

  test("a folder outside the home folder is fine", () => {
    expect(validate(withTarget(outside), context).ok).toBe(true)
  })
})

describe("validate: two folders of one repository", () => {
  const sameRepository = (shared: string[]): Config.Context => ({
    ...context,
    probe: { ...Config.diskProbe, repository: (folder) => (shared.includes(folder) ? "/repo/.git" : `${folder}/.git`) },
  })

  test("two folders that run in a worktree and share a repository are refused, the way they could never start", () => {
    const both = withTarget(api, { additionalFolders: [web], folderSettings: { [web]: { worktree: true } }, worktree: true })

    const message = refused(validate(both, sameRepository([api, web])))
    expect(message).toMatch(/same repository/)
    expect(message).toContain(api)
    expect(message).toContain(web)
  })

  test("one of them without a worktree, or two repositories, is fine", () => {
    const one = withTarget(api, { additionalFolders: [web], folderSettings: { [web]: { worktree: true } }, worktree: false })
    expect(validate(one, sameRepository([api, web])).ok).toBe(true)

    const two = withTarget(api, { additionalFolders: [web], folderSettings: { [web]: { worktree: true } }, worktree: true })
    expect(validate(two, sameRepository([])).ok).toBe(true)
  })
})

describe("validate: per-folder settings and worktrees", () => {
  test("folder settings are for the folders of the set only, and ~ keys are normalized", () => {
    const saved = accepted(
      validate(
        withTarget(api, { additionalFolders: [web], folderSettings: { "~/dev/web": { worktree: true, branch: " feat/x " }, [api]: { branch: "main-2" } } }),
      ),
    )
    expect(saved).toMatchObject({ folderSettings: { [web]: { worktree: true, branch: "feat/x" }, [api]: { branch: "main-2" } } })
    expect(refused(validate(withTarget(api, { folderSettings: { [plain]: { worktree: false } } }), context))).toMatch(/not one of the project's folders/)
  })

  test("a folder's branch must be a valid git branch name", () => {
    expect(refused(validate(withTarget(api, { folderSettings: { [api]: { branch: "a b" } } }), context))).toMatch(/space/)
    expect(refused(validate(withTarget(api, { folderSettings: { [api]: { branch: "x.lock" } } }), context))).toMatch(/\.lock/)
  })

  test("worktree: true needs a git repository, a .git directory or a .git file", () => {
    expect(validate(withTarget(api), { ...context }).ok).toBe(true)
    expect(validate(at(api, { worktree: true }), context).ok).toBe(true)
    expect(validate(at(web, { worktree: true }), context).ok).toBe(true)
    expect(refused(validate(at(plain, { worktree: true }), context))).toMatch(/not a git repository/)
    expect(refused(validate(withTarget(api, { additionalFolders: [plain], folderSettings: { [plain]: { worktree: true } } }), context))).toMatch(
      /not a git repository/,
    )
    expect(validate(withTarget(plain, { additionalFolders: [web], folderSettings: { [web]: { worktree: true } } }), context).ok).toBe(true)
  })

  test("a folder that is not a repository may keep worktree false", () => {
    expect(validate(withTarget(plain, { folderSettings: { [plain]: { worktree: false } } }), context).ok).toBe(true)
  })
})

describe("validate: settings", () => {
  test("the branch is checked as a git branch name and trimmed", () => {
    expect(accepted(validate(at(api, { worktree: true, branch: " fix/it " }))).branch).toBe("fix/it")
    expect(refused(validate(at(api, { worktree: true, branch: "-x" })))).toMatch(/starts with/)
  })

  test("a blank variant is dropped, an incomplete model is refused", () => {
    const saved = accepted(validate(at(api, { variant: " high ", model: { providerID: "claude-agent", id: "opus" } })))
    expect(saved).toEqual(settings({ model: { providerID: "claude-agent", id: "opus" }, variant: "high" }))
    expect(accepted(validate(at(api, { variant: " " }))).variant).toBeUndefined()
    expect(refused(validate(at(api, { model: { providerID: "x", id: " " } })))).toMatch(/model/)
  })

  test("the defaults are trimmed and checked", () => {
    expect(refused(Config.cleanDefaults({ worktree: true, model: { providerID: "", id: "x" } }))).toMatch(/model/)
    expect(accepted(Config.cleanDefaults({ worktree: true, variant: " high " }))).toEqual({ worktree: true, variant: "high" })
  })
})

describe("edits", () => {
  test("sets, replaces and drops a project's settings, and sets the defaults", () => {
    let file = Config.withProject(Config.withProject(Config.empty, "1", settings()), "2", settings({ worktree: true }))
    expect(Object.keys(file.projects)).toEqual(["1", "2"])
    file = Config.withProject(file, "1", settings({ variant: "low" }))
    expect(file.projects["1"]).toEqual(settings({ variant: "low" }))
    expect(Object.keys(Config.without(file, "1").projects)).toEqual(["2"])
    expect(Config.without(file, "nope")).toEqual(file)
    expect(Config.withDefaults(file, { worktree: true }).defaults).toEqual({ worktree: true })
  })
})

describe("the file on disk", () => {
  const fresh = () => path.join(mkdtempSync(path.join(root, "case-")), "projects.json")

  const save = (file: string, projectID: string, main: string) =>
    Config.update(file, (current) => {
      const checked = Config.validate(settings(), main, context)
      return checked.ok ? { ok: true, value: { file: Config.withProject(current, projectID, checked.value), value: checked.value } } : checked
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
    await Effect.runPromise(save(file, "one", api))
    await Effect.runPromise(save(file, "two", web))
    expect(Object.keys(accepted(Config.load(file, home).file).projects)).toEqual(["one", "two"])
  })

  test("many writes at once do not lose each other, and leave no temporary file", async () => {
    const file = fresh()
    const ids = Array.from({ length: 25 }, (_, index) => `p${index}`)
    const results = await Effect.runPromise(Effect.all(ids.map((id) => save(file, id, plain)), { concurrency: "unbounded" }))
    expect(results.every((result) => result.ok)).toBe(true)
    expect(Object.keys(accepted(Config.load(file, home).file).projects).toSorted()).toEqual(ids.toSorted())
    expect(readdirSync(path.dirname(file))).toEqual(["projects.json"])
  })

  test("a damaged file is reported and never overwritten", async () => {
    const file = fresh()
    const broken = '{ "projects": { "a": { "worktree": '
    writeFileSync(file, broken)
    expect(refused(Config.load(file, home).file)).toContain(file)

    expect(refused(await Effect.runPromise(save(file, "new", api)))).toMatch(/Fix the file by hand/)
    expect(readFileSync(file, "utf8")).toBe(broken)
  })

  test("a folder where the file should be is damaged, not a crash", () => {
    const file = fresh()
    mkdirSync(file)
    expect(refused(Config.load(file, home).file)).toContain("regular file")
  })
})
