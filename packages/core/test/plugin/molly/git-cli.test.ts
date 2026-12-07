import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { MollyGit } from "@opencode/schema/molly-git"
import { GitCli } from "../../../src/plugin/molly/git-cli"
import { ForgeRunner } from "../../../src/plugin/molly/forge/runner"
import * as GitlabForge from "../../../src/plugin/molly/forge/gitlab"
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
  cpSync(path.join(fixtures, "gitlab"), path.join(state, "gitlab"), { recursive: true })
  writeFileSync(path.join(state, "calls.log"), "")
})

const github = MollyGit.parseRef("https://github.com/mollykitten/molly/pull/57")!
const gitlab = MollyGit.parseRef("https://git.corp.example/group/sub/repo/-/merge_requests/212")!
const gitlabPort = MollyGit.parseRef("https://git.corp.example:8443/group/sub/repo/-/merge_requests/212")!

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

const lastApi = () => calls().filter((line) => line[0] === "api")
const envs = () => readFileSync(path.join(state, "env.log"), "utf8").split("\n").filter(Boolean)

describe("what glab is given", () => {
  test("the host is forced, the variables that name another host are removed, and a token in the environment goes only to gitlab.com", () => {
    const base = { GITLAB_TOKEN: "t", GITLAB_ACCESS_TOKEN: "t", OAUTH_TOKEN: "t", GITLAB_URI: "https://evil.example", GITLAB_API_HOST: "evil.example", GL_HOST: "evil.example", GITLAB_HOST: "evil.example", HOME: "/h" }
    const selfHosted = ForgeRunner.envOf(base, { env: GitlabForge.environmentFor("git.corp.example:8443") })
    expect(selfHosted.GITLAB_HOST).toBe("git.corp.example:8443")

    for (const name of ["GITLAB_TOKEN", "GITLAB_ACCESS_TOKEN", "OAUTH_TOKEN", "GITLAB_URI", "GITLAB_API_HOST", "GL_HOST"]) expect(selfHosted[name]).toBeUndefined()
    expect(selfHosted.HOME).toBe("/h")
    const public_ = ForgeRunner.envOf(base, { env: GitlabForge.environmentFor("gitlab.com") })
    expect(public_.GITLAB_HOST).toBe("gitlab.com")
    expect(public_.GITLAB_TOKEN).toBe("t")
    expect(public_.GITLAB_URI).toBeUndefined()
  })
})

describe("GitCli with a fake glab", () => {
  test("a look reads the merge request, its discussions, approvals, project and the jobs of its pipeline, by URL-encoded path", async () => {
    const result = await GitCli.fetch(gitlab, 1)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot).toMatchObject({ state: "open", merge: "blocked", comments: 3, threads: { open: 1, total: 2 }, approvals: { required: 2, given: 1 } })
    expect(result.snapshot.ci).toMatchObject({ state: "failing", failed: 1 })
    const paths = lastApi().map((line) => line[4]!)
    expect(paths).toContain("projects/group%2Fsub%2Frepo/merge_requests/212")
    expect(paths).toContain("projects/group%2Fsub%2Frepo/merge_requests/212/discussions?per_page=100")
    expect(paths).toContain("projects/group%2Fsub%2Frepo/merge_requests/212/approvals")
    expect(paths).toContain("projects/group%2Fsub%2Frepo")
    expect(paths).toContain("projects/group%2Fsub%2Frepo/pipelines/9001/jobs?per_page=100")
    // Every call is a read, asks for the headers, and names its host in GITLAB_HOST, never in an environment it did not set.
    for (const line of lastApi()) expect(line.slice(0, 4)).toEqual(["api", "-i", "--method", "GET"])
    expect(new Set(envs())).toEqual(new Set(["GITLAB_HOST=git.corp.example"]))
  })

  test("a host with a port goes in GITLAB_HOST with the port, because --hostname refuses one", async () => {
    const result = await GitCli.fetch(gitlabPort, 1)
    expect(result.ok).toBe(true)
    expect(new Set(envs())).toEqual(new Set(["GITLAB_HOST=git.corp.example:8443"]))
    expect(calls().every((line) => !line.includes("--hostname"))).toBe(true)
  })

  test("what the host will not tell (approvals, discussions) is left out and the look still works", async () => {
    put("gitlab/status.approvals", "403")
    put("gitlab/status.discussions", "403")
    const result = await GitCli.fetch(gitlab, 1)
    expect(result.ok && result.snapshot.approvals).toBeUndefined()
    expect(result.ok && result.snapshot.threads).toBeUndefined()
    // The note count of the merge request stands in for the comments.
    expect(result.ok && result.snapshot.comments).toBe(4)
  })

  test("a merge request that is not there, a token that is not good, and glab not installed are told apart", async () => {
    put("gitlab/status.mr", "404")
    expect(await GitCli.fetch(gitlab, 1)).toMatchObject({ ok: false, failure: { kind: "notfound", message: expect.stringContaining("merge request") } })
    put("gitlab/status.mr", "401")
    expect(await GitCli.fetch(gitlab, 1)).toMatchObject({ ok: false, failure: { kind: "auth", message: expect.stringContaining("glab auth login") } })
    put("gitlab/status.mr", "200")
    process.env.PATH = path.join(root, "nothing-here")
    expect(await GitCli.fetch(gitlab, 1)).toMatchObject({ ok: false, failure: { kind: "missing" } })
  })

  test("merge: a PUT pinned to the commit, never auto_merge, the branch left alone; squash is a field, the method must be one the project allows", async () => {
    const sha = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567"
    expect(GitCli.isFailure(await GitCli.merge(gitlab, "squash", sha))).toBe(false)
    const put_ = lastApi().at(-1)!
    expect(put_.slice(0, 4)).toEqual(["api", "-i", "--method", "PUT"])
    expect(put_[4]).toBe("projects/group%2Fsub%2Frepo/merge_requests/212/merge")
    expect(put_).toContain(`sha=${sha}`)
    expect(put_).toContain("squash=true")
    expect(put_).toContain("should_remove_source_branch=false")
    expect(put_.join(" ")).not.toMatch(/auto_merge|merge_when_pipeline_succeeds/)
    await GitCli.merge(gitlab, "merge", sha)
    expect(lastApi().at(-1)).toContain("squash=false")
    // The project merges with a merge commit: "rebase" is not one of its ways, and nothing is sent.
    const before = lastApi().length
    expect(await GitCli.merge(gitlab, "rebase", sha)).toMatchObject({ kind: "failed", message: expect.stringContaining("does not merge that way") })
    expect(lastApi().slice(before).every((line) => line.includes("GET"))).toBe(true)
  })

  test("a merge GitLab refuses is said in our words: 405, 409, 422", async () => {
    const sha = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567"
    put("gitlab/status.merge", "405")
    expect(await GitCli.merge(gitlab, "merge", sha)).toMatchObject({ message: expect.stringContaining("cannot be merged right now") })
    put("gitlab/status.merge", "409")
    expect(await GitCli.merge(gitlab, "merge", sha)).toMatchObject({ message: expect.stringContaining("new commit") })
    put("gitlab/status.merge", "422")
    expect(await GitCli.merge(gitlab, "merge", sha)).toMatchObject({ message: expect.stringContaining("could not merge") })
  })

  test("the log of a failed job: the end of it, colours and control characters gone; only a job id is asked for", async () => {
    const log = await GitCli.failedLog(gitlab, "5002")
    expect(GitCli.isFailure(log)).toBe(false)
    if (GitCli.isFailure(log)) return
    expect(log.text).toContain("(fail) tunnel > restarts after a drop")
    expect(log.text).not.toContain("\u001b")
    expect(lastApi().at(-1)![4]).toBe("projects/group%2Fsub%2Frepo/jobs/5002/trace")
    const before = calls().length
    expect(GitCli.isFailure(await GitCli.failedLog(gitlab, "../../x"))).toBe(true)
    expect(calls().length).toBe(before)
  })

  test("the open merge request of a branch", async () => {
    const remote = { host: "gitlab", hostname: "git.corp.example", repo: "group/sub/repo" } as const
    expect(await GitCli.forBranch(remote, "fix-tunnel")).toMatchObject({ host: "gitlab", number: 212, url: "https://git.corp.example/group/sub/repo/-/merge_requests/212" })
    expect(lastApi().at(-1)![4]).toBe("projects/group%2Fsub%2Frepo/merge_requests?source_branch=fix-tunnel&state=opened&per_page=5")
    // A branch name that could pass for a flag is not asked about.
    const before = calls().length
    expect(await GitCli.forBranch(remote, "--head")).toBeUndefined()
    expect(calls().length).toBe(before)
    put("gitlab/forbranch.json", "[]")
    expect(await GitCli.forBranch(remote, "none")).toBeUndefined()
  })

  test("GitHub finds the pull request of a branch with gh pr list --head, read only", async () => {
    put("list.json", JSON.stringify([{ number: 57, url: "https://github.com/mollykitten/molly/pull/57" }]))
    const remote = { host: "github", hostname: "github.com", repo: "mollykitten/molly" } as const
    expect(await GitCli.forBranch(remote, "dd-git")).toMatchObject({ host: "github", number: 57 })
    expect(calls().at(-1)).toEqual(["pr", "list", "--repo", "github.com/mollykitten/molly", "--head", "dd-git", "--state", "open", "--json", "number,url", "--limit", "5"])
  })

  test("whether glab is signed in on a host, and whether it is there at all", async () => {
    expect(await GitCli.authState("gitlab", "git.corp.example:8443")).toBe("signed-in")
    expect(envs().at(-1)).toBe("GITLAB_HOST=git.corp.example:8443")
    put("auth.fail", "")
    expect(await GitCli.authState("gitlab", "git.corp.example")).toBe("signed-out")
    rmSync(path.join(state, "auth.fail"))
    process.env.PATH = path.join(root, "nothing-here")
    expect(await GitCli.authState("gitlab", "git.corp.example")).toBe("missing")
    expect(await GitCli.authState("gitlab", "bad host")).toBe("signed-out")
  })

  test("a folder's remote is read with the hosts the person added", async () => {
    const answer = (url: string): GitCli.Runner => async () => ({ code: 0, stdout: `${url}\n`, stderr: "" })
    const hosts = [{ hostname: "git.corp.example", forge: "gitlab" }] as const
    expect(await GitCli.remote("/x", answer("git@git.corp.example:group/sub/repo.git"), hosts)).toEqual({ host: "gitlab", hostname: "git.corp.example", repo: "group/sub/repo" })
    expect(await GitCli.remote("/x", answer("git@git.corp.example:group/sub/repo.git"))).toEqual({ host: "github", hostname: "git.corp.example", repo: "group/sub/repo" })
  })
})
