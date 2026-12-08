import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { ClaudePresets } from "@opencode/core/plugin/molly/projects-claude"
import { ProjectsConfig as Config } from "@opencode/core/plugin/molly/projects-config"

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-projects-claude-")))
const home = path.join(root, "home")
const mollyHome = path.join(root, "molly-home")
const api = path.join(home, "dev", "api")
const web = path.join(home, "dev", "web")
const plain = path.join(home, "dev", "plain")
const solo = path.join(home, "dev", "solo")
const support = path.join(home, "Library", "Application Support")
const claudeFile = path.join(support, "Claude", "ccd-session-presets.json")
const homeFile = path.join(support, "Claude-Home", "ccd-session-presets.json")

const context: Config.Context = { home, mollyHome, probe: Config.diskProbe }
const known: ClaudePresets.KnownModel = (model) => model.providerID === "claude-agent" && model.id === "claude-opus-4"

const preset = (id: string, name: string, cwd: string | undefined, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  createdAt: 1000,
  lastUsedAt: 5000,
  target: { kind: "local", ...(cwd === undefined ? {} : { cwd }), additionalFolders: [], folderSettings: {} },
  settings: { modelId: "claude-opus-4", effort: "high", worktree: false, branch: "" },
  ...extra,
})

const fixture = {
  presets: [
    preset("p1", "API", "~/dev/api", {
      target: {
        kind: "local",
        cwd: "~/dev/api",
        additionalFolders: ["~/dev/web"],
        folderSettings: { "~/dev/web": { worktree: true, branch: "feat/web" } },
      },
      settings: { modelId: "claude-opus-4", effort: "high", worktree: true, branch: "api-work" },
    }),
    preset("p2", "Gone", "~/dev/gone"),
    preset("p3", "Remote box", "/srv/app", { target: { kind: "ssh", cwd: "/srv/app" } }),
    preset("p4", "No folder", undefined),
    preset("p5", "api", "~/dev/plain", { lastUsedAt: 9000, settings: { modelId: "claude-unreleased", effort: "low", worktree: false } }),
    "not a preset",
  ],
}

const homeFixture = [preset("h1", "From home", "~/dev/solo", { createdAt: "2026-01-01T00:00:00Z", lastUsedAt: undefined })]

// Built when the file loads: the describe blocks below read the fixtures while the tests are being collected.
{
  for (const dir of [api, web, plain, solo, path.dirname(claudeFile), path.dirname(homeFile), mollyHome]) mkdirSync(dir, { recursive: true })
  mkdirSync(path.join(api, ".git"))
  writeFileSync(path.join(web, ".git"), "gitdir: ../api/.git/worktrees/web\n")
  writeFileSync(claudeFile, JSON.stringify(fixture))
  writeFileSync(homeFile, JSON.stringify(homeFixture))
}
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** Each folder on this machine is a project of its own, keyed by its path, as the registry would answer for these folders. */
const locate: ClaudePresets.Locate = (cwd) => (Config.diskProbe.isDirectory(cwd) ? { id: `project:${cwd}`, canonical: cwd } : undefined)
/** For the presets of the invented `/Users/x` folders, which a probe says are there. */
const anywhere: ClaudePresets.Locate = (cwd) => ({ id: `project:${cwd}`, canonical: cwd })

const settings = (more: Partial<Config.Settings> = {}): Config.Settings => ({ additionalFolders: [], folderSettings: {}, worktree: false, ...more })

describe("where it reads", () => {
  test("only the two presets files of Claude and Claude-Home", () => {
    expect(ClaudePresets.sources("/h")).toEqual([
      { source: "claude", file: "/h/Library/Application Support/Claude/ccd-session-presets.json" },
      { source: "claude-home", file: "/h/Library/Application Support/Claude-Home/ccd-session-presets.json" },
    ])

    const asked: string[] = []
    ClaudePresets.read("/h", (file) => {
      asked.push(file)
      return undefined
    })
    expect(asked).toEqual([
      "/h/Library/Application Support/Claude/ccd-session-presets.json",
      "/h/Library/Application Support/Claude-Home/ccd-session-presets.json",
    ])
  })

  test("an import opens only the file its keys name", () => {
    const asked: string[] = []
    const spy = (file: string) => {
      asked.push(path.basename(path.dirname(file)))
      return undefined
    }
    ClaudePresets.read("/h", spy, ClaudePresets.sourcesOf(["claude:p1", "claude:p2"]))
    expect(asked).toEqual(["Claude"])
    asked.length = 0
    ClaudePresets.read("/h", spy, ClaudePresets.sourcesOf(["claude-home:h1"]))
    expect(asked).toEqual(["Claude-Home"])
    asked.length = 0
    ClaudePresets.read("/h", spy, ClaudePresets.sourcesOf(["nonsense", ":x", "other:1"]))
    expect(asked).toEqual([])
    expect([...ClaudePresets.sourcesOf(["claude:a", "claude-home:b", "claude:c"])].toSorted()).toEqual(["claude", "claude-home"])
  })

  test("a file that is not there adds nothing", () => {
    expect(ClaudePresets.read(path.join(root, "nobody"))).toEqual({ presets: [], unusable: [] })
  })

  test("a file that is not JSON, or has no list, is one unusable entry named after it", () => {
    const broken = ClaudePresets.read("/h", (file) => (file.includes("Claude-Home") ? undefined : "{nope"))
    expect(broken.presets).toEqual([])
    expect(broken.unusable).toHaveLength(1)
    expect(broken.unusable[0]).toMatchObject({ name: "/h/Library/Application Support/Claude/ccd-session-presets.json" })
    expect(broken.unusable[0]!.reason).toMatch(/not valid JSON/)

    const shapeless = ClaudePresets.read("/h", (file) => (file.includes("Claude-Home") ? undefined : '{"other":1}'))
    expect(shapeless.unusable[0]!.reason).toMatch(/no list/)
  })

  test("a read that throws is reported, and the other file is still read", () => {
    const found = ClaudePresets.read("/h", (file) => {
      if (!file.includes("Claude-Home")) throw new Error("denied")
      return JSON.stringify([preset("h", "H", "/x")])
    })
    expect(found.unusable[0]).toMatchObject({ reason: "denied" })
    expect(found.presets.map((item) => item.key)).toEqual(["claude-home:h"])
  })
})

describe("reading the presets", () => {
  const found = ClaudePresets.read(home)

  test("takes an array or { presets }, from both files, with ~ expanded", () => {
    expect(found.presets.map((item) => item.key)).toEqual(["claude:p1", "claude:p2", "claude:p5", "claude-home:h1"])
    expect(found.presets[0]).toMatchObject({
      name: "API",
      cwd: api,
      additionalFolders: [web],
      folderSettings: { [web]: { worktree: true, branch: "feat/web" } },
      modelId: "claude-opus-4",
      effort: "high",
      worktree: true,
      branch: "api-work",
      createdAt: 1000,
      lastUsedAt: 5000,
    })
    expect(found.presets[3]).toMatchObject({ name: "From home", cwd: solo, createdAt: Date.parse("2026-01-01T00:00:00Z"), worktree: false })
    expect(found.presets[3]!.lastUsedAt).toBeUndefined()
  })

  test("skips a preset that is not local, has no folder or is not an object, with the reason", () => {
    expect(found.unusable.map((item) => [item.key, item.name])).toEqual([
      ["claude:p3", "Remote box"],
      ["claude:p4", "No folder"],
      ["claude:#5", "preset #6"],
    ])
    expect(found.unusable[0]!.reason).toMatch(/"ssh"/)
    expect(found.unusable[1]!.reason).toMatch(/no folder/)
  })

  test("a preset with no kind is read as local, and one with no id is keyed by its position", () => {
    const parsed = ClaudePresets.parseFile(JSON.stringify([{ name: "X", target: { cwd: "/x" } }]), "claude", "f", home)
    expect(parsed.presets).toEqual([
      expect.objectContaining({ key: "claude:#0", name: "X", cwd: "/x", additionalFolders: [], folderSettings: {}, worktree: false }),
    ])
  })

  test("a relative folder makes the preset unusable", () => {
    const parsed = ClaudePresets.parseFile(JSON.stringify([{ id: "r", name: "R", target: { cwd: "dev/x" } }]), "claude", "f", home)
    expect(parsed.presets).toEqual([])
    expect(parsed.unusable[0]!.reason).toMatch(/absolute/)
  })
})

// The shape Claude Desktop really writes (paths and ids invented).
const ACCOUNT_A = "0a1b2c3d-1111-4222-8333-444455556666"
const ACCOUNT_B = "9f8e7d6c-aaaa-4bbb-8ccc-ddddeeeeffff"

const realPreset = (id: string, name: string, cwd: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  createdAt: 1000,
  lastUsedAt: 5000,
  target: { kind: "local", cwd },
  settings: { modelId: "claude-opus-5-5", effort: "xhigh", worktree: false },
  ...extra,
})

const twoAccounts = JSON.stringify({
  byAccount: {
    [ACCOUNT_A]: {
      presets: [
        realPreset("a1", "API", "/Users/x/dev/api", {
          target: {
            kind: "local",
            cwd: "/Users/x/dev/api",
            additionalFolders: ["/Users/x/dev/web"],
            folderSettings: { "/Users/x/dev/web": { worktree: true, branch: "feat/web" } },
          },
          settings: { modelId: "claude-sonnet-5-5", effort: "high", worktree: true, branch: "api-work" },
        }),
        realPreset("a2", "Bare", "/Users/x/dev/bare", { settings: undefined }),
      ],
      builtIns: { local: { settings: { modelId: "claude-haiku-5-5", effort: "low", worktree: false } } },
      seededFromDraft: true,
    },
    [ACCOUNT_B]: { presets: [realPreset("b1", "Docs", "/Users/x/dev/docs")] },
    [ACCOUNT_B + "-empty"]: { builtIns: {} },
  },
})

describe("the shape Claude Desktop writes (byAccount)", () => {
  test("a file with two accounts gives the presets of both, each with its account", () => {
    const parsed = ClaudePresets.parseFile(twoAccounts, "claude", "f", "/Users/x")
    expect(parsed.unusable).toEqual([])
    expect(parsed.presets.map((item) => [item.key, item.name, item.account])).toEqual([
      [`claude:${ACCOUNT_A}:a1`, "API", ACCOUNT_A],
      [`claude:${ACCOUNT_A}:a2`, "Bare", ACCOUNT_A],
      [`claude:${ACCOUNT_B}:b1`, "Docs", ACCOUNT_B],
    ])
    expect(parsed.presets[0]).toMatchObject({
      cwd: "/Users/x/dev/api",
      additionalFolders: ["/Users/x/dev/web"],
      folderSettings: { "/Users/x/dev/web": { worktree: true, branch: "feat/web" } },
      modelId: "claude-sonnet-5-5",
      effort: "high",
      worktree: true,
      branch: "api-work",
    })
  })

  test("a preset with no settings runs with its account's built-in Local settings; with none of those, with nothing", () => {
    const [, bare, docs] = ClaudePresets.parseFile(twoAccounts, "claude", "f", "/Users/x").presets
    expect(bare).toMatchObject({ modelId: "claude-haiku-5-5", effort: "low", worktree: false })
    expect(docs).toMatchObject({ modelId: "claude-opus-5-5" })

    const none = ClaudePresets.parseFile(JSON.stringify({ byAccount: { [ACCOUNT_A]: { presets: [{ id: "n", name: "N", target: { cwd: "/n" } }] } } }), "claude", "f")
    expect(none.presets[0]!.modelId).toBeUndefined()
    expect(none.presets[0]!.effort).toBeUndefined()
    expect(none.presets[0]!.worktree).toBe(false)
  })

  test("an account with no list adds nothing, and a file of such accounts is an empty list, not an error", () => {
    expect(ClaudePresets.parseFile(JSON.stringify({ byAccount: { [ACCOUNT_A]: { builtIns: {} } } }), "claude", "f")).toEqual({ presets: [], unusable: [] })
    expect(ClaudePresets.parseFile(JSON.stringify({ byAccount: {} }), "claude", "f")).toEqual({ presets: [], unusable: [] })
  })

  test("Claude and Claude-Home are read together, and a preset in both (same folder and name) is listed once", () => {
    const homeCopy = JSON.stringify({
      byAccount: {
        [ACCOUNT_A]: { presets: [realPreset("zz", "api", "/Users/x/dev/api"), realPreset("h2", "Only home", "/Users/x/dev/home")] },
      },
    })
    const found = ClaudePresets.read("/Users/x", (file) => (file.includes("Claude-Home") ? homeCopy : twoAccounts))
    expect(found.presets.map((item) => item.name)).toEqual(["API", "Bare", "Docs", "Only home"])
    expect(found.presets.at(-1)!.key).toBe(`claude-home:${ACCOUNT_A}:h2`)
  })

  test("the list names the account only when there is more than one", () => {
    const home2 = "/Users/x"
    const probe: Config.Context = { home: home2, mollyHome, probe: { isDirectory: () => true, hasGit: () => true, real: (folder) => folder } }
    const several = ClaudePresets.rows(ClaudePresets.parseFile(twoAccounts, "claude", "f", home2), Config.empty, probe, known, anywhere)
    expect(several.presets.map((row) => row.account)).toEqual([ACCOUNT_A.slice(0, 8), ACCOUNT_A.slice(0, 8), ACCOUNT_B.slice(0, 8)])

    const one = JSON.stringify({ byAccount: { [ACCOUNT_A]: { presets: [realPreset("o", "One", "/Users/x/dev/api")] } } })
    const single = ClaudePresets.rows(ClaudePresets.parseFile(one, "claude", "f", home2), Config.empty, probe, known, anywhere)
    expect(single.presets[0]!.account).toBeUndefined()
  })

  test("a preset with folderSettings is imported with them, for the folders it lists", () => {
    const found = ClaudePresets.parseFile(twoAccounts, "claude", "f", "/Users/x")
    const draft = ClaudePresets.draftOf(found.presets[0]!, "/Users/x/dev/api", known)
    expect(draft).toMatchObject({
      additionalFolders: ["/Users/x/dev/web"],
      folderSettings: { "/Users/x/dev/web": { worktree: true, branch: "feat/web" } },
    })
  })
})

describe("a preset's model", () => {
  const catalog = (...ids: string[]): ClaudePresets.KnownModel => (model) => model.providerID === "claude-agent" && ids.includes(model.id)
  const agent = (id: string) => ({ providerID: "claude-agent", id })

  test("the same ID when the catalog lists it, with nothing to say", () => {
    expect(ClaudePresets.mapModel("claude-opus-5-5", catalog("opus", "claude-opus-5-5"))).toEqual({ model: agent("claude-opus-5-5") })
    expect(ClaudePresets.mapModel("opus", catalog("opus"))).toEqual({ model: agent("opus") })
    expect(ClaudePresets.mapModel("claude-fable-5-2[1m]", catalog("claude-fable-5-2[1m]"))).toEqual({ model: agent("claude-fable-5-2[1m]") })
  })

  test("an ID with a version that is not listed becomes the alias of its family, and the row says so", () => {
    const mapped = ClaudePresets.mapModel("claude-opus-4-1", catalog("opus", "sonnet"))
    expect(mapped.model).toEqual(agent("opus"))
    expect(mapped.note).toBe("Model mapped to alias opus (was claude-opus-4-1).")
    expect(ClaudePresets.mapModel("claude-haiku-4-5-20251001", catalog("haiku")).model).toEqual(agent("haiku"))
  })

  test("[1m] is never dropped without saying so", () => {
    const withoutAlias = ClaudePresets.mapModel("claude-fable-5-2[1m]", catalog("claude-fable-5-2", "fable"))
    expect(withoutAlias.model).toEqual(agent("claude-fable-5-2"))
    expect(withoutAlias.note).toMatch(/\[1m\]/)

    const toAlias = ClaudePresets.mapModel("claude-opus-4-1[1m]", catalog("opus"))
    expect(toAlias.model).toEqual(agent("opus"))
    expect(toAlias.note).toBe("Model mapped to alias opus (was claude-opus-4-1[1m]). The 1M-context form ([1m]) is not kept: Molly picks the context from the model.")

    expect(ClaudePresets.mapModel("sonnet[1m]", catalog("sonnet")).note).toMatch(/\[1m\]/)
  })

  test("opusplan is a mode of Claude Code, not Opus: no model, with a note", () => {
    const mapped = ClaudePresets.mapModel("opusplan", catalog("opus", "sonnet"))
    expect(mapped.model).toBeUndefined()
    expect(mapped.note).toMatch(/opusplan.*no equivalent/)
    expect(ClaudePresets.mapModel("claude-mystery-9", catalog("opus")).model).toBeUndefined()
  })

  test("none, with a note, when the catalog has neither the ID nor the alias", () => {
    expect(ClaudePresets.mapModel("claude-opus-5-5", catalog()).model).toBeUndefined()
    expect(ClaudePresets.mapModel("claude-opus-5-5", catalog()).note).toMatch(/not in the Claude Agent catalog/)
  })

  test("effort becomes the variant, or the nearest level the model has, or nothing, with a note", () => {
    expect(ClaudePresets.mapEffort("high", undefined)).toEqual({ variant: "high" })
    expect(ClaudePresets.mapEffort("high", ["low", "high"])).toEqual({ variant: "high" })
    expect(ClaudePresets.mapEffort("xhigh", ["low", "medium", "high"])).toEqual({ variant: "high", note: "Effort xhigh mapped to high: the model has no xhigh." })
    expect(ClaudePresets.mapEffort("medium", ["low", "high"]).variant).toBe("low")
    expect(ClaudePresets.mapEffort("high", []).variant).toBeUndefined()
    expect(ClaudePresets.mapEffort("high", []).note).toMatch(/no effort levels/)
    expect(ClaudePresets.mapEffort("turbo", ["low"]).variant).toBeUndefined()
  })

  test("the draft maps both against the catalog, and a preset's row carries the notes", () => {
    const found = ClaudePresets.parseFile(twoAccounts, "claude", "f", "/Users/x")
    const [, , docs] = found.presets
    const catalog: ClaudePresets.Catalog = Object.assign(
      (model: { providerID: string; id: string }) => model.providerID === "claude-agent" && ["opus"].includes(model.id),
      { variants: () => ["low", "high"] },
    )
    expect(ClaudePresets.draftOf(docs!, "/Users/x/dev/docs", catalog)).toMatchObject({ model: agent("opus"), variant: "high" })

    const probe: Config.Context = { home: "/Users/x", mollyHome, probe: { isDirectory: () => true, hasGit: () => true, real: (folder) => folder } }
    const [row] = ClaudePresets.rows({ presets: [docs!], unusable: [] }, Config.empty, probe, catalog, anywhere).presets
    expect(row!.note).toBe("Model mapped to alias opus (was claude-opus-5-5). Effort xhigh mapped to high: the model has no xhigh.")
  })
})

describe("the same preset in two places", () => {
  const body = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({ byAccount: { [ACCOUNT_A]: { presets: [realPreset("x", "API", "/Users/x/dev/api", extra)] } } })

  test("the same in everything is one row; one that differs in its folders or model is named as left out, not dropped silently", () => {
    const same = ClaudePresets.read("/Users/x", (file) => (file.includes("Claude-Home") ? body() : body()))
    expect(same.presets).toHaveLength(1)
    expect(same.unusable).toEqual([])

    for (const extra of [
      { settings: { modelId: "claude-sonnet-5-5", effort: "xhigh", worktree: false } },
      { target: { kind: "local", cwd: "/Users/x/dev/api", additionalFolders: ["/Users/x/dev/web"] } },
      { settings: { modelId: "claude-opus-5-5", effort: "xhigh", worktree: true } },
    ]) {
      const found = ClaudePresets.read("/Users/x", (file) => (file.includes("Claude-Home") ? body(extra) : body()))
      expect(found.presets.map((item) => item.name)).toEqual(["API"])
      expect(found.unusable).toHaveLength(1)
      expect(found.unusable[0]).toMatchObject({ key: `claude-home:${ACCOUNT_A}:x`, name: "API" })
      expect(found.unusable[0]!.reason).toMatch(/differs from it.*only the first can be imported/)
    }
  })

  test("two accounts that each keep their own preset of one name and folder stay two rows", () => {
    const text = JSON.stringify({
      byAccount: {
        [ACCOUNT_A]: { presets: [realPreset("a", "API", "/Users/x/dev/api")] },
        [ACCOUNT_B]: { presets: [realPreset("b", "API", "/Users/x/dev/api", { settings: { modelId: "claude-haiku-5-5" } })] },
      },
    })
    const found = ClaudePresets.read("/Users/x", (file) => (file.includes("Claude-Home") ? undefined : text))
    expect(found.presets.map((item) => item.account)).toEqual([ACCOUNT_A, ACCOUNT_B])
    expect(found.unusable).toEqual([])
  })
})

describe("a folder a session may not work in", () => {
  test("a preset whose main folder is protected (~/.ssh) is listed with the reason and is not imported", () => {
    const ssh = path.join(home, ".ssh")
    mkdirSync(ssh, { recursive: true })
    const found: ClaudePresets.Found = {
      presets: [{ key: "k", name: "Keys", cwd: ssh, additionalFolders: [], folderSettings: {}, worktree: false }],
      unusable: [],
    }
    const [row] = ClaudePresets.rows(found, Config.empty, context, known, locate).presets
    expect(row!.problem).toMatch(/\.ssh/)

    const result = ClaudePresets.importPresets(["k"], found, Config.empty, context, known, locate)
    expect(result.imported).toEqual([])
    expect(result.skipped[0]).toMatchObject({ key: "k", name: "Keys" })
    expect(result.skipped[0]!.reason).toMatch(/cannot work there/)
  })
})

describe("the list the dialog shows", () => {
  test("says whether the folder exists and what would stop an import", () => {
    const rows = ClaudePresets.rows(ClaudePresets.read(home), Config.empty, context, known, locate)
    expect(rows.presets.map((row) => [row.key, row.name, row.exists, row.problem])).toEqual([
      ["claude:p1", "API", true, undefined],
      ["claude:p2", "Gone", false, expect.stringMatching(/not a folder/)],
      ["claude:p5", "api", true, undefined],
      ["claude-home:h1", "From home", true, undefined],
    ])
    expect(rows.presets[0]).toMatchObject({ cwd: api, additionalFolders: [web], worktree: true })
    expect(rows.skipped.map((item) => item.name)).toEqual(["Remote box", "No folder", "preset #6"])
  })

  test("a preset whose folder is gone is listed with a problem", () => {
    const found: ClaudePresets.Found = {
      presets: [{ key: "claude:g", name: "G", cwd: path.join(home, "dev", "gone"), additionalFolders: [], folderSettings: {}, worktree: false }],
      unusable: [],
    }
    const [row] = ClaudePresets.rows(found, Config.empty, context, known, locate).presets
    expect(row).toMatchObject({ exists: false })
    expect(row!.problem).toMatch(/not a folder/)
  })
})

describe("importing", () => {
  const found = ClaudePresets.read(home)
  const run = (keys: string[], file = Config.empty, models = known) => ClaudePresets.importPresets(keys, found, file, context, models, locate)

  test("a preset becomes the settings of its folder's project: folders, branch and worktree choices", () => {
    const { imported, file } = run(["claude:p1"])
    expect(imported).toEqual([
      {
        projectID: `project:${api}`,
        name: "API",
        settings: expect.objectContaining({ additionalFolders: [web], folderSettings: { [web]: { worktree: true, branch: "feat/web" } }, worktree: true, branch: "api-work" }),
      },
    ])
    expect(file.projects).toEqual({ [`project:${api}`]: imported[0]!.settings })
  })

  test("the model becomes claude-agent/<modelId> only when the catalog has it, and effort becomes the variant", () => {
    expect(run(["claude:p1"]).imported[0]!.settings).toMatchObject({ model: { providerID: "claude-agent", id: "claude-opus-4" }, variant: "high" })

    // claude-unreleased is no family of Claude Agent's: no model, and the effort stays as written
    const other = run(["claude:p5"]).imported[0]!.settings
    expect(other.model).toBeUndefined()
    expect(other.variant).toBe("low")

    expect(run(["claude:p1"], Config.empty, () => false).imported[0]!.settings.model).toBeUndefined()
  })

  test("a project that has settings gets the preset's instead, and the row says it replaces them", () => {
    const before: Config.File = { version: 1, projects: { [`project:${api}`]: settings({ variant: "low" }) } }
    expect(ClaudePresets.rows(found, before, context, known, locate).presets.map((row) => [row.key, row.replaces])).toEqual([
      ["claude:p1", true],
      ["claude:p2", undefined],
      ["claude:p5", undefined],
      ["claude-home:h1", undefined],
    ])
    expect(run(["claude:p1"], before).file.projects[`project:${api}`]).toMatchObject({ worktree: true, variant: "high" })
  })

  test("two chosen presets of one project: the first is imported, the second is skipped with the reason", () => {
    const twice: ClaudePresets.Found = {
      presets: [
        { key: "a", name: "A", cwd: plain, additionalFolders: [], folderSettings: {}, worktree: false },
        { key: "b", name: "B", cwd: plain, additionalFolders: [], folderSettings: {}, worktree: false, effort: "low" },
      ],
      unusable: [],
    }
    const result = ClaudePresets.importPresets(["a", "b"], twice, Config.empty, context, known, locate)
    expect(result.imported.map((item) => item.name)).toEqual(["A"])
    expect(result.skipped).toEqual([{ key: "b", name: "B", reason: expect.stringMatching(/"A" was chosen for the same project/) }])
  })

  test("a preset with a folder that is gone is skipped with the reason, and the rest are imported", () => {
    const result = ClaudePresets.importPresets(["claude:p2", "claude:p1"], found, Config.empty, context, known, locate)
    expect(result.imported.map((item) => item.name)).toEqual(["API"])
    expect(result.skipped).toEqual([{ key: "claude:p2", name: "Gone", reason: expect.stringMatching(/not a folder/) }])
  })

  test("a preset that breaks a rule is skipped too: a worktree where there is no repository", () => {
    const broken: ClaudePresets.Found = {
      presets: [{ key: "k", name: "W", cwd: plain, additionalFolders: [], folderSettings: {}, worktree: true }],
      unusable: [],
    }
    const result = ClaudePresets.importPresets(["k"], broken, Config.empty, context, known, locate)
    expect(result.imported).toEqual([])
    expect(result.skipped[0]!.reason).toMatch(/not a git repository/)
  })

  test("settings Claude keeps for a folder it no longer lists are left behind", () => {
    const stale: ClaudePresets.Found = {
      presets: [
        {
          key: "k",
          name: "S",
          cwd: api,
          additionalFolders: [],
          folderSettings: { [api]: { branch: "keep" }, [path.join(home, "dev", "old")]: { worktree: true } },
          worktree: false,
        },
      ],
      unusable: [],
    }
    const result = ClaudePresets.importPresets(["k"], stale, Config.empty, context, known, locate)
    expect(result.skipped).toEqual([])
    expect(result.imported[0]!.settings).toMatchObject({ folderSettings: { [api]: { branch: "keep" } } })
  })

  test("a preset in a subfolder of its project keeps its folders, but not settings for the subfolder", () => {
    const sub = path.join(api, "packages")
    mkdirSync(sub, { recursive: true })
    const nested: ClaudePresets.Found = {
      presets: [{ key: "k", name: "N", cwd: sub, additionalFolders: [web], folderSettings: { [sub]: { branch: "x" } }, worktree: false }],
      unusable: [],
    }
    const result = ClaudePresets.importPresets(["k"], nested, Config.empty, context, known, () => ({ id: "repo", canonical: api }))
    expect(result.imported).toEqual([{ projectID: "repo", name: "N", settings: expect.objectContaining({ additionalFolders: [web], folderSettings: {} }) }])
  })

  test("a preset that is not local, an unknown key and a repeated key", () => {
    const result = run(["claude:p3", "claude:nope", "claude-home:h1", "claude-home:h1"])
    expect(result.imported.map((item) => item.name)).toEqual(["From home"])
    expect(result.skipped.map((item) => item.key)).toEqual(["claude:p3", "claude:nope"])
    expect(result.skipped[0]!.reason).toMatch(/"ssh"/)
    expect(result.skipped[1]!.reason).toMatch(/no such preset/)
  })

  test("importing nothing changes nothing", () => {
    const file: Config.File = { version: 1, projects: { one: settings() } }
    expect(run([], file)).toEqual({ file, imported: [], skipped: [] })
  })
})
