import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { ProjectsConfig as Config } from "@opencode/core/plugin/molly/projects-config"
import { ProjectsMigration as Migration } from "@opencode/core/plugin/molly/projects-migration"
import { Effect } from "effect"

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-projects-migration-")))
const home = path.join(root, "home")
const mollyHome = path.join(root, "molly-home")
const repo = path.join(home, "dev", "repo")
const repoSub = path.join(repo, "packages", "app")
const lib = path.join(home, "dev", "lib")
const notes = path.join(home, "dev", "notes")
afterAll(() => rmSync(root, { recursive: true, force: true }))

const context: Config.Context = { home, mollyHome, probe: Config.diskProbe }
const paths: Migration.Paths = {
  environments: path.join(mollyHome, "environments.json"),
  projects: path.join(mollyHome, "projects.json"),
  report: path.join(mollyHome, "projects-migration.json"),
}

/** A registry where everything under `repo` is one project (as a repository is), and any other folder is its own. */
const registry = (names: Record<string, string> = {}) => {
  const renamed: Array<[string, string]> = []
  const value: Migration.Registry = {
    resolve: (directory) =>
      Effect.succeed(directory.startsWith(repo) ? { id: "p-repo", canonical: repo } : { id: `p-${path.basename(directory)}`, canonical: directory }),
    name: (projectID) => Effect.succeed(names[projectID]),
    rename: (projectID, name) => Effect.sync(() => void renamed.push([projectID, name])),
  }
  return { value, renamed }
}

const environment = (name: string, cwd: string, more: Record<string, unknown> = {}) => ({
  id: name.toLowerCase(),
  name,
  createdAt: 1,
  lastUsedAt: 1,
  target: { kind: "local", cwd, additionalFolders: [], folderSettings: {} },
  settings: { worktree: false },
  ...more,
})

const writeEnvironments = (content: unknown) => writeFileSync(paths.environments, typeof content === "string" ? content : JSON.stringify(content))
const projectsOnDisk = () => {
  const loaded = Config.load(paths.projects, home).file
  if (!loaded.ok) throw new Error(loaded.message)
  return loaded.value
}
const report = () => JSON.parse(readFileSync(paths.report, "utf8"))

beforeEach(() => {
  rmSync(mollyHome, { recursive: true, force: true })
  for (const dir of [mollyHome, repoSub, lib, notes]) mkdirSync(dir, { recursive: true })
  mkdirSync(path.join(repo, ".git"), { recursive: true })
})

describe("the move from environments to projects", () => {
  test("one environment becomes its project's settings; its name goes to a project with none", async () => {
    writeEnvironments({
      version: 1,
      environments: [
        environment("Backend", repo, {
          target: { kind: "local", cwd: repo, additionalFolders: [lib], folderSettings: { [lib]: { branch: "feat/x" } } },
          settings: { worktree: true, branch: "work", agent: "scout", model: { providerID: "claude-agent", id: "opus" }, variant: "high" },
        }),
      ],
    })
    const r = registry()
    const result = await Effect.runPromise(Migration.run(paths, r.value, context))

    expect(result).toEqual({ migrated: [{ environment: "Backend", projectID: "p-repo" }], skipped: [], shownAt: null })
    expect(projectsOnDisk().projects).toEqual({
      "p-repo": {
        additionalFolders: [lib],
        folderSettings: { [lib]: { branch: "feat/x" } },
        worktree: true,
        branch: "work",
        model: { providerID: "claude-agent", id: "opus" },
        variant: "high",
      },
    })
    expect(r.renamed).toEqual([["p-repo", "Backend"]])
    expect(existsSync(paths.environments)).toBe(false)
    expect(existsSync(`${paths.environments}.bak`)).toBe(true)
    expect(report()).toEqual({ migrated: [{ environment: "Backend", projectID: "p-repo" }], skipped: [], shownAt: null })
  })

  test("a project that has a name keeps it", async () => {
    writeEnvironments({ environments: [environment("Backend", repo)] })
    const r = registry({ "p-repo": "Mine" })
    await Effect.runPromise(Migration.run(paths, r.value, context))
    expect(r.renamed).toEqual([])
  })

  test("two environments of one project: the most recently used wins, the other is reported", async () => {
    writeEnvironments({
      environments: [
        environment("Old", repo, { lastUsedAt: 10, settings: { worktree: false, variant: "low" } }),
        environment("Recent", repoSub, { lastUsedAt: 20, settings: { worktree: false, variant: "high" } }),
        environment("Lib", lib, { lastUsedAt: 5 }),
      ],
    })
    const result = await Effect.runPromise(Migration.run(paths, registry().value, context))

    expect(result?.migrated).toEqual([
      { environment: "Recent", projectID: "p-repo" },
      { environment: "Lib", projectID: "p-lib" },
    ])
    expect(result?.skipped).toEqual([{ environment: "Old", reason: 'Another environment of the same project ("Recent") was used more recently.' }])
    expect(projectsOnDisk().projects["p-repo"]).toMatchObject({ variant: "high" })
  })

  test("an environment whose folder is gone is skipped with the reason, and the others move", async () => {
    writeEnvironments({ environments: [environment("Gone", path.join(home, "dev", "gone")), environment("Notes", notes)] })
    const result = await Effect.runPromise(Migration.run(paths, registry().value, context))
    expect(result?.migrated).toEqual([{ environment: "Notes", projectID: "p-notes" }])
    expect(result?.skipped).toEqual([{ environment: "Gone", reason: expect.stringContaining("not on this machine") }])
  })

  test("settings a project could not keep (a worktree without a repository) are reported, not moved", async () => {
    writeEnvironments({ environments: [environment("Notes", notes, { settings: { worktree: true } })] })
    const result = await Effect.runPromise(Migration.run(paths, registry().value, context))
    expect(result?.migrated).toEqual([])
    expect(result?.skipped).toEqual([{ environment: "Notes", reason: expect.stringContaining("not a git repository") }])
  })

  test("Local becomes the defaults (its agent is dropped), and the branch prefix carries over", async () => {
    writeEnvironments({
      version: 1,
      branchPrefix: "work",
      builtIns: { local: { settings: { worktree: true, agent: "scout", model: { providerID: "claude-agent", id: "opus" }, variant: "low" } } },
      environments: [],
    })
    await Effect.runPromise(Migration.run(paths, registry().value, context))
    expect(projectsOnDisk()).toEqual({
      version: 1,
      branchPrefix: "work",
      defaults: { worktree: true, model: { providerID: "claude-agent", id: "opus" }, variant: "low" },
      projects: {},
    })
  })

  test("a second run does nothing, and nothing runs without an environments file or with a projects file", async () => {
    writeEnvironments({ environments: [environment("Notes", notes)] })
    expect(await Effect.runPromise(Migration.run(paths, registry().value, context))).toBeDefined()
    const written = readFileSync(paths.projects, "utf8")

    // The old file comes back (restored by hand, say): projects.json is there, so it is left alone.
    writeEnvironments({ environments: [environment("Lib", lib)] })
    expect(await Effect.runPromise(Migration.run(paths, registry().value, context))).toBeUndefined()
    expect(readFileSync(paths.projects, "utf8")).toBe(written)
    expect(existsSync(paths.environments)).toBe(true)

    rmSync(mollyHome, { recursive: true, force: true })
    mkdirSync(mollyHome)
    expect(await Effect.runPromise(Migration.run(paths, registry().value, context))).toBeUndefined()
    expect(existsSync(paths.projects)).toBe(false)
  })

  test("an environments file that is not JSON is kept as the backup and reported", async () => {
    writeEnvironments("{nope")
    const result = await Effect.runPromise(Migration.run(paths, registry().value, context))
    expect(result?.skipped).toEqual([{ environment: "environments.json", reason: "It is not valid JSON. It is kept as environments.json.bak." }])
    expect(readFileSync(`${paths.environments}.bak`, "utf8")).toBe("{nope")
    expect(projectsOnDisk().projects).toEqual({})
  })

  test("an environment with a folder that is not an absolute path is reported, not moved without it", async () => {
    writeEnvironments({
      environments: [
        environment("Relative extra", repo, { target: { kind: "local", cwd: repo, additionalFolders: ["dev/lib"] } }),
        environment("Relative main", "dev/notes"),
        environment("Notes", notes),
      ],
    })
    const result = await Effect.runPromise(Migration.run(paths, registry().value, context))
    expect(result?.migrated).toEqual([{ environment: "Notes", projectID: "p-notes" }])
    expect(result?.skipped).toEqual([
      { environment: "Relative extra", reason: 'Its additional folder "dev/lib" is not an absolute path.' },
      { environment: "Relative main", reason: 'Its folder "dev/notes" is not an absolute path.' },
    ])
  })

  test("something other than a regular file where environments.json should be is reported, without a crash", async () => {
    mkdirSync(paths.environments)
    const result = await Effect.runPromise(Migration.run(paths, registry().value, context))
    expect(result).toEqual({ migrated: [], skipped: [{ environment: "environments.json", reason: "It is not a regular file under 1 MB. It is kept as environments.json.bak." }], shownAt: null })
    expect(projectsOnDisk().projects).toEqual({})
  })

  test("a move that cannot write projects.json is not done: no project is named, and the next start moves it again", async () => {
    writeEnvironments({ environments: [environment("Backend", repo)] })
    // projects.json is a link into a "folder" that is a file, so writing it fails, whoever runs the test.
    const blocker = path.join(mollyHome, "blocker")
    writeFileSync(blocker, "x")
    symlinkSync(path.join(blocker, "projects.json"), paths.projects)

    const first = registry()
    const failed = await Effect.runPromiseExit(Migration.run(paths, first.value, context))
    expect(failed._tag).toBe("Failure")
    expect(first.renamed).toEqual([])
    expect(existsSync(paths.environments)).toBe(true)
    expect(existsSync(`${paths.environments}.bak`)).toBe(false)

    rmSync(paths.projects)
    rmSync(blocker)
    const second = registry()
    const result = await Effect.runPromise(Migration.run(paths, second.value, context))
    expect(result?.migrated).toEqual([{ environment: "Backend", projectID: "p-repo" }])
    expect(second.renamed).toEqual([["p-repo", "Backend"]])
    expect(existsSync(`${paths.environments}.bak`)).toBe(true)
  })

  test("the report counts until it is acknowledged, once", async () => {
    writeEnvironments({ environments: [environment("Notes", notes), environment("Gone", path.join(home, "dev", "gone"))] })
    await Effect.runPromise(Migration.run(paths, registry().value, context))
    expect(Migration.pending(paths.report)).toEqual({ migrated: 1, skipped: 1 })

    await Effect.runPromise(Migration.acknowledge(paths.report, 1234))
    expect(Migration.pending(paths.report)).toBeUndefined()
    expect(report().shownAt).toBe(1234)
    await Effect.runPromise(Migration.acknowledge(paths.report, 9999))
    expect(report().shownAt).toBe(1234)
    expect(Migration.pending(path.join(mollyHome, "none.json"))).toBeUndefined()
  })
})
