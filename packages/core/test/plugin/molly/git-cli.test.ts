import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { MollyGit } from "@opencode/schema/molly-git"
import { GitCli } from "../../../src/plugin/molly/git-cli"
import { MollyGitPlugin } from "../../../src/plugin/molly/git"

// The real runner, against a fake `gh` and `glab` in a PATH of its own: nothing here reaches a host. The fakes and their
// fixtures are the ones the app's e2e uses (`packages/schema/test/fixtures/git`).
const fixtures = path.resolve(import.meta.dir, "../../../../schema/test/fixtures/git")
const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-git-cli-")))
const bin = path.join(root, "bin")
const state = path.join(root, "state")
mkdirSync(bin, { recursive: true })
for (const name of ["gh", "glab"]) copyFileSync(path.join(fixtures, "bin", name), path.join(bin, name))
for (const name of ["gh", "glab"]) require("node:fs").chmodSync(path.join(bin, name), 0o755)

const saved = { PATH: process.env.PATH, FAKE_GH_DIR: process.env.FAKE_GH_DIR }
afterAll(() => {
  process.env.PATH = saved.PATH
  if (saved.FAKE_GH_DIR === undefined) delete process.env.FAKE_GH_DIR
  else process.env.FAKE_GH_DIR = saved.FAKE_GH_DIR
  rmSync(root, { recursive: true, force: true })
})

const put = (name: string, text: string) => writeFileSync(path.join(state, name), text)
const calls = () =>
  readFileSync(path.join(state, "calls.log"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t").filter((part, index, all) => index < all.length - 1 || part !== ""))

beforeEach(() => {
  rmSync(state, { recursive: true, force: true })
  mkdirSync(state, { recursive: true })
  process.env.FAKE_GH_DIR = state
  process.env.PATH = `${bin}${path.delimiter}${saved.PATH}`
  put("view.json", readFileSync(path.join(fixtures, "gh-view.json"), "utf8"))
  put("checks.json", readFileSync(path.join(fixtures, "gh-checks.pending.json"), "utf8"))
  put("glab-view.json", readFileSync(path.join(fixtures, "glab-view.json"), "utf8"))
  writeFileSync(path.join(state, "calls.log"), "")
})

const github = MollyGit.parseRef("https://github.com/mollykitten/molly/pull/57")!
const gitlab = MollyGit.parseRef("https://gitlab.example.com/group/sub/repo/-/merge_requests/9")!

describe("GitCli with a fake gh", () => {
  test("fetch reads the view and the checks with an argument list, always --repo", async () => {
    const result = await GitCli.fetch(github, 1)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot).toMatchObject({ state: "draft", ci: { state: "pending", pending: 1, passed: 1 } })
    const log = calls()
    expect(log).toContainEqual(["pr", "checks", "57", "--repo", "github.com/mollykitten/molly", "--json", MollyGit.GH_CHECK_FIELDS.join(",")])
    expect(log).toContainEqual(["pr", "view", "57", "--repo", "github.com/mollykitten/molly", "--json", MollyGit.GH_VIEW_FIELDS.join(",")])
    // Every call names the repository.
    expect(log.every((line) => line.includes("--repo"))).toBe(true)
  })

  test("a failing CI still prints its list when gh exits 1 (and 8 while it runs)", async () => {
    put("checks.json", readFileSync(path.join(fixtures, "gh-checks.failing.json"), "utf8"))
    put("checks.exit", "1")
    const failing = await GitCli.fetch(github, 1)
    expect(failing.ok && failing.snapshot.ci).toMatchObject({ state: "failing", failed: 2 })
    put("checks.json", "")
    put("checks.exit", "1")
    // "no checks reported": the rollup stands in.
    const none = await GitCli.fetch(github, 1)
    expect(none.ok && none.snapshot.ci.checks.length).toBeGreaterThan(0)
  })

  test("not signed in, not installed, and a pull request that is not there are told apart, in our own words", async () => {
    put("auth.fail", "")
    const auth = await GitCli.fetch(github, 1)
    expect(auth).toMatchObject({ ok: false, failure: { kind: "auth", message: expect.stringContaining("gh auth login") } })
    // The program's own words are not repeated.
    expect(JSON.stringify(auth).includes("To get started")).toBe(false)

    rmSync(path.join(state, "auth.fail"))
    process.env.PATH = path.join(root, "nothing-here")
    const missing = await GitCli.fetch(github, 1)
    expect(missing).toMatchObject({ ok: false, failure: { kind: "missing" } })
  })

  test("GitLab goes through glab with the repository\'s address in --repo", async () => {
    const result = await GitCli.fetch(gitlab, 1)
    expect(result.ok && result.snapshot.ci.state).toBe("failing")
    expect(calls()).toContainEqual(["mr", "view", "9", "--repo", "https://gitlab.example.com/group/sub/repo", "-F", "json"])
  })

  test("a reference that fails the checks never reaches a program", async () => {
    for (const bad of [
      { ...github, repo: "-x/y" },
      { ...github, number: 0 },
      { ...github, hostname: "bad host" },
    ]) {
      expect(await GitCli.fetch(bad, 1)).toMatchObject({ ok: false })
    }
    expect(readFileSync(path.join(state, "calls.log"), "utf8")).toBe("")
  })

  test("merge pins the commit, names one method, and never asks for auto-merge or admin rights", async () => {
    const sha = "9f2c1a7e5b0d4c33a1f8e6d2b7a90c4e1d5f6a38"
    expect(GitCli.isFailure(await GitCli.merge(github, "squash", sha))).toBe(false)
    expect(calls().at(-1)).toEqual(["pr", "merge", "57", "--repo", "github.com/mollykitten/molly", "--squash", "--match-head-commit", sha])
    await GitCli.merge(gitlab, "rebase", sha)
    const last = calls().at(-1)!
    expect(last).toEqual(["mr", "merge", "9", "--repo", "https://gitlab.example.com/group/sub/repo", "--yes", "--auto-merge=false", "--sha", sha, "--rebase"])
    for (const line of calls()) for (const forbidden of ["--auto", "--admin", "--delete-branch", "-d"]) expect(line).not.toContain(forbidden)

    put("merge.exit", "1")
    expect(GitCli.isFailure(await GitCli.merge(github, "merge", sha))).toBe(true)
    // A sha that is not a sha is refused before any program runs.
    const before = calls().length
    expect(GitCli.isFailure(await GitCli.merge(github, "merge", "--admin"))).toBe(true)
    expect(calls().length).toBe(before)
  })
})

describe("a shell request that names this plugin's RPC", () => {
  test("is recognized in the spellings a plain attempt uses, and ordinary commands are not", () => {
    for (const text of [
      "curl -X POST http://127.0.0.1:4096/api/rpc/molly.git/merge",
      "curl http://x/api//rpc/molly.git/setAutoFix",
      "curl 'http://x/api/rpc/molly.git/bind'",
      "curl http://x/api/rpc/molly.git%2Fmerge".replace("%2F", "/"),
      "opencode api rpc.call molly.git merge",
    ])
      expect(MollyGitPlugin.reachesApi(text)).toBe(true)
    for (const text of ["gh pr view 12 --repo a/b", "git status", "echo molly.git is a file name", "curl http://x/api/rpc/molly.environments/list"])
      expect(MollyGitPlugin.reachesApi(text)).toBe(false)
  })
})
