import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { LinksConfig } from "@opencode/core/plugin/molly/links-config"

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-links-config-")))
const home = path.join(root, "home")
const project = path.join(root, "project")
const client = path.join(root, "client")
const core = path.join(root, "core")
const molly = path.join(root, "molly-home")
const env = { MOLLY_HOME: molly }

const git = (dir: string, head: string) => {
  mkdirSync(path.join(dir, ".git"), { recursive: true })
  writeFileSync(path.join(dir, ".git", "HEAD"), head)
}

beforeAll(() => {
  for (const dir of [home, project, client, core, molly]) mkdirSync(dir, { recursive: true })
  git(client, "ref: refs/heads/feature/tunnel\n")
  git(core, "0123456789abcdef0123456789abcdef01234567\n")
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const entry = (written: string, name: string, extra: Partial<LinksConfig.Entry> = {}): LinksConfig.Entry => ({ path: written, name, ...extra })

describe("links file", () => {
  test("reads repos, and defaults the name to the directory name", () => {
    const parsed = LinksConfig.parseProject(
      JSON.stringify({ repos: [{ path: "../client", role: "client", ref: "main" }, { path: "~/dev/kitten core", name: "core" }] }),
    )
    expect(parsed).toEqual({
      ok: true,
      repos: [
        { path: "../client", name: "client", role: "client", ref: "main" },
        { path: "~/dev/kitten core", name: "core" },
      ],
    })
  })

  test("a file that cannot be read is an error, never an empty list", () => {
    expect(LinksConfig.parseProject("{")).toMatchObject({ ok: false })
    expect(LinksConfig.parseProject(JSON.stringify({ repos: "x" }))).toMatchObject({ ok: false })
    expect(LinksConfig.parseProject(JSON.stringify({ repos: [{ path: "" }] }))).toMatchObject({ ok: false })
  })

  test("refuses names that are not one plain word, reserved names, duplicates and too many repos", () => {
    const bad = (repos: unknown) => LinksConfig.parseProject(JSON.stringify({ repos }))
    expect(bad([{ path: "/a", name: "has space" }])).toMatchObject({ ok: false })
    expect(bad([{ path: "/a", name: "a/b" }])).toMatchObject({ ok: false })
    expect(bad([{ path: "/a", name: "files" }])).toMatchObject({ ok: false })
    expect(bad([{ path: "/a", name: "x" }, { path: "/b", name: "x" }])).toMatchObject({ ok: false, error: expect.stringContaining("twice") })
    const many = Array.from({ length: LinksConfig.MAX_REPOS + 1 }, (_, index) => ({ path: `/r${index}`, name: `r${index}` }))
    expect(bad(many)).toMatchObject({ ok: false })
  })

  test("groups follow the same rules", () => {
    expect(LinksConfig.parseGroups(JSON.stringify({ groups: { sota: [{ path: "~/dev/sota-client", role: "client" }] } }))).toEqual({
      ok: true,
      groups: { sota: [{ path: "~/dev/sota-client", name: "sota-client", role: "client" }] },
    })
    expect(LinksConfig.parseGroups(JSON.stringify({ groups: { "bad name": [] } }))).toMatchObject({ ok: false })
    expect(LinksConfig.parseGroups("nope")).toMatchObject({ ok: false })
  })

  test("render and parse round-trip", () => {
    const repos = [entry("~/dev/api", "api", { role: "core", ref: "main" }), entry("/x/y", "y")]
    expect(LinksConfig.parseProject(LinksConfig.render(repos))).toEqual({ ok: true, repos })
  })

  test("a path under home is written as ~", () => {
    expect(LinksConfig.tilde(path.join(home, "dev/api"), home)).toBe("~/dev/api")
    expect(LinksConfig.tilde("/opt/api", home)).toBe("/opt/api")
  })
})

describe("resolving a repo", () => {
  test("reads the branch from .git without running git, and a detached HEAD as a short commit", () => {
    expect(LinksConfig.resolve(entry(client, "client"), { directory: project, home })).toMatchObject({ state: "ok", branch: "feature/tunnel" })
    expect(LinksConfig.resolve(entry(core, "core"), { directory: project, home })).toMatchObject({ state: "ok", branch: "0123456" })
  })

  test("follows a worktree's .git pointer", () => {
    const tree = path.join(root, "tree")
    const gitdir = path.join(root, "common", "worktrees", "tree")
    mkdirSync(tree, { recursive: true })
    mkdirSync(gitdir, { recursive: true })
    writeFileSync(path.join(tree, ".git"), `gitdir: ${gitdir}\n`)
    writeFileSync(path.join(gitdir, "HEAD"), "ref: refs/heads/wip\n")
    expect(LinksConfig.branchOf(tree)).toBe("wip")
  })

  test("a path that does not exist fails with a sentence that names it", () => {
    const result = LinksConfig.resolve(entry("~/dev/nope", "nope"), { directory: project, home })
    expect(result).toMatchObject({ state: "missing", problem: "~/dev/nope does not exist." })
  })

  test("a file is not a directory", () => {
    const file = path.join(root, "file.txt")
    writeFileSync(file, "x")
    expect(LinksConfig.resolve(entry(file, "file"), { directory: project, home })).toMatchObject({ state: "invalid", problem: expect.stringContaining("not a directory") })
  })

  test("refuses the project, its parents, its insides, / and the home directory", () => {
    const refuse = (target: string) => LinksConfig.resolve(entry(target, "t"), { directory: project, home })
    expect(refuse(project).state).toBe("invalid")
    expect(refuse(root).state).toBe("invalid")
    mkdirSync(path.join(project, "sub"), { recursive: true })
    expect(refuse(path.join(project, "sub")).state).toBe("invalid")
    expect(refuse("/").state).toBe("invalid")
    expect(refuse(home).state).toBe("invalid")
  })

  test("a relative path is relative to the project directory", () => {
    expect(LinksConfig.resolve(entry("../client", "client"), { directory: project, home })).toMatchObject({ state: "ok", path: client })
  })
})

describe("loading a project", () => {
  const write = (dir: string, text: string) => {
    mkdirSync(path.join(dir, ".molly"), { recursive: true })
    writeFileSync(path.join(dir, ".molly/links.json"), text)
  }

  test("no file means nothing linked", () => {
    const empty = path.join(root, "empty")
    mkdirSync(empty, { recursive: true })
    expect(LinksConfig.load({ directory: empty, env, home })).toMatchObject({ file: "none", repos: [], active: [] })
  })

  test("a file nobody approved is visible but not used, and an approved one is used until it changes", () => {
    const text = LinksConfig.render([entry(client, "client", { role: "client" })])
    write(project, text)
    const fresh = LinksConfig.load({ directory: project, env, home })
    expect(fresh).toMatchObject({ file: "ok", trust: "unapproved", active: [] })
    expect(LinksConfig.view(fresh).repos[0]).toMatchObject({ name: "client", state: "unapproved" })

    mkdirSync(path.join(molly, "links"), { recursive: true })
    writeFileSync(
      LinksConfig.trustFile(env),
      JSON.stringify({ projects: { [project]: LinksConfig.hash(text) } }),
    )
    const approved = LinksConfig.load({ directory: project, env, home })
    expect(approved).toMatchObject({ trust: "trusted" })
    expect(approved.active.map((repo) => repo.name)).toEqual(["client"])
    expect(LinksConfig.view(approved).repos[0]).toMatchObject({ state: "ok", branch: "feature/tunnel" })

    // Someone adds a repo behind the user's back: the approval is for the old text only.
    write(project, LinksConfig.render([entry(client, "client"), entry(core, "core")]))
    expect(LinksConfig.load({ directory: project, env, home })).toMatchObject({ trust: "changed", active: [] })
  })

  test("an invalid file uses nothing and says why", () => {
    const broken = path.join(root, "broken")
    write(broken, "{ not json")
    const loaded = LinksConfig.load({ directory: broken, env, home })
    expect(loaded).toMatchObject({ file: "invalid", active: [] })
    expect(loaded.error).toContain(".molly/links.json is not valid")
  })
})

describe("what a path belongs to", () => {
  const repos = [LinksConfig.resolve(entry(client, "client"), { directory: project, home })]

  test("a file, a directory glob and a nested path belong to the repo; a sibling does not", () => {
    expect(LinksConfig.owner(repos, path.join(client, "src/a.ts"))?.name).toBe("client")
    expect(LinksConfig.owner(repos, `${path.join(client, "src")}/*`)?.name).toBe("client")
    expect(LinksConfig.owner(repos, `${client}/*`)?.name).toBe("client")
    expect(LinksConfig.owner(repos, `${client}-evil/x`)).toBeUndefined()
    expect(LinksConfig.owner(repos, path.join(core, "x"))).toBeUndefined()
    expect(LinksConfig.owner(repos, "src/a.ts")).toBeUndefined()
  })

  test("a symlink inside the repo that leads out does not widen the grant", () => {
    symlinkSync(home, path.join(client, "out"))
    expect(LinksConfig.owner(repos, path.join(client, "out/secret"))).toBeUndefined()
  })

  test(".. cannot climb out", () => {
    expect(LinksConfig.owner(repos, path.join(client, "../core/x"))).toBeUndefined()
  })
})

describe("the prompt", () => {
  test("the rule for the brain and scout is under 400 characters", () => {
    expect(LinksConfig.GUIDANCE.length).toBeLessThan(400)
  })

  test("a repo's description names it, its role, its path and its branch", () => {
    const text = LinksConfig.describe(
      LinksConfig.resolve(entry(client, "client", { role: "client", ref: "main" }), { directory: project, home }),
    )
    expect(text).toContain("client (client)")
    expect(text).toContain(client)
    expect(text).toContain("branch feature/tunnel")
    expect(text).toContain("pinned to main")
    expect(text.length).toBeLessThan(400)
  })
})
