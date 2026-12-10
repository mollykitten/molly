import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { ProjectsBind } from "../../../src/plugin/molly/projects-bind"

let base: string
let main: string
let extra: string
let linked: string
let stranger: string
let strangerTree: string

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" })

const repo = (name: string) => {
  const dir = path.join(base, name)
  mkdirSync(dir, { recursive: true })
  git(dir, "init", "-q", "-b", "main")
  git(dir, "config", "user.email", "t@example.com")
  git(dir, "config", "user.name", "T")
  writeFileSync(path.join(dir, "a.txt"), "a")
  git(dir, "add", ".")
  git(dir, "commit", "-q", "-m", "first")

  return realpathSync(dir)
}

const project = () => ({ name: "acme-kit", main, additionalFolders: [extra] })

beforeAll(() => {
  base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-projects-bind-")))
  main = repo("main")
  extra = repo("extra")
  stranger = repo("stranger")
  linked = path.join(base, "extra-wt")
  git(extra, "worktree", "add", "-q", "-b", "molly/x", linked)
  linked = realpathSync(linked)
  strangerTree = path.join(base, "stranger-wt")
  git(stranger, "worktree", "add", "-q", "-b", "molly/y", strangerTree)
  strangerTree = realpathSync(strangerTree)
})

afterAll(() => {
  // The directory was made by this run under a unique name; remove exactly it.
  if (base?.includes("molly-projects-bind-")) rmSync(base, { recursive: true, force: true })
})

describe("ProjectsBind.check", () => {
  test("accepts the project's main and additional folders and worktrees of their repositories", () => {
    expect(ProjectsBind.check(project(), [extra, linked])).toEqual({ ok: true, folders: [extra, linked] })
    expect(ProjectsBind.check(project(), [main])).toEqual({ ok: true, folders: [main] })
  })

  test("refuses a repository the project does not list, and a worktree of one", () => {
    expect(ProjectsBind.check(project(), [stranger])).toMatchObject({ ok: false })
    expect(ProjectsBind.check(project(), [strangerTree])).toMatchObject({ ok: false })
    expect(ProjectsBind.check(project(), [extra, strangerTree])).toMatchObject({ ok: false })
  })

  test("refuses the home directory, the filesystem root, a relative path, a missing folder and a file", () => {
    const file = path.join(base, "plain.txt")
    writeFileSync(file, "x")

    for (const bad of [os.homedir(), "/", "extra", path.join(base, "nope"), file])
      expect(ProjectsBind.check(project(), [bad]), bad).toMatchObject({ ok: false })
  })

  test("a folder that is no repository is refused unless the project lists it", () => {
    const plain = path.join(base, "plain-dir")
    mkdirSync(plain)
    expect(ProjectsBind.check(project(), [plain])).toMatchObject({ ok: false })
    expect(
      ProjectsBind.check({ ...project(), additionalFolders: [extra, realpathSync(plain)] }, [plain]),
    ).toEqual({ ok: true, folders: [realpathSync(plain)] })
  })

  test("a subfolder of a repository does not open the repository's other worktrees", () => {
    const sub = path.join(extra, "packages")
    mkdirSync(sub)
    const listed = { ...project(), additionalFolders: [sub] }

    expect(ProjectsBind.check(listed, [linked])).toMatchObject({ ok: false })
    expect(ProjectsBind.check(listed, [extra])).toMatchObject({ ok: false })
    expect(ProjectsBind.check(listed, [realpathSync(sub)])).toEqual({ ok: true, folders: [realpathSync(sub)] })
  })

  test("a folder inside a worktree is not a worktree root, so it is refused even when its repository is listed", () => {
    const inside = path.join(linked, "src")
    mkdirSync(inside)

    expect(ProjectsBind.check(project(), [inside])).toMatchObject({ ok: false })
  })

  test("duplicates collapse, and a long list is refused", () => {
    expect(ProjectsBind.check(project(), [extra, extra])).toEqual({ ok: true, folders: [extra] })
    expect(ProjectsBind.check(project(), Array.from({ length: 17 }, () => extra))).toMatchObject({ ok: false })
  })

  test("the repository check is git's, so a folder that only looks related is refused", () => {
    const fake = path.join(base, "fake")
    mkdirSync(path.join(fake, ".git"), { recursive: true })
    expect(ProjectsBind.check(project(), [fake])).toMatchObject({ ok: false })
  })
})

describe("ProjectsBind.inside", () => {
  test("a request is inside when every resource lies in a recorded folder", () => {
    expect(ProjectsBind.inside([`${extra}/*`], [extra])).toBe(true)
    expect(ProjectsBind.inside([`${extra}/src/deep`, extra], [extra])).toBe(true)
    expect(ProjectsBind.inside([`${extra}/*`, `${stranger}/*`], [extra])).toBe(false)
  })

  test("a sibling, a parent and a lookalike prefix are outside", () => {
    expect(ProjectsBind.inside([`${extra}-old/*`], [extra])).toBe(false)
    expect(ProjectsBind.inside([`${base}/*`], [extra])).toBe(false)
    expect(ProjectsBind.inside([`${extra}/../stranger`], [extra])).toBe(false)
  })

  test("nothing recorded, or nothing asked, is not inside", () => {
    expect(ProjectsBind.inside([`${extra}/*`], [])).toBe(false)
    expect(ProjectsBind.inside([], [extra])).toBe(false)
  })
})

describe("ProjectsBind.reachesApi", () => {
  test.each([
    ["curl -X POST http://127.0.0.1:49411/api/rpc/molly.projects/save -d '{}'", true],
    ["curl 'http://localhost:1/api/rpc/molly.projects/bind?x=1'", true],
    ['curl "http://localhost:1/api/rpc/molly%2Eprojects/save"', true],
    ["curl http://localhost:1/api/rpc/MOLLY.PROJECTS/save", true],
    ["opencode api rpc.call --rpcID molly.projects --method save", true],
    ["curl http://localhost:1/api//rpc/molly.projects//save", true],
  ])("%s", (command, reached) => {
    expect(ProjectsBind.reachesApi(command)).toBe(reached)
  })

  test("ordinary work on the code that mentions it is not blocked", () => {
    for (const command of ["grep -rn molly.projects packages/core/src", "git log -- packages/schema/src/molly-projects.ts", "bun test test/plugin/molly/projects-rpc.test.ts", "curl http://localhost:1/api/session", "opencode api session.list", "cat docs/molly/projects.md"])
      expect(ProjectsBind.reachesApi(command), command).toBe(false)
  })
})

describe("ProjectsBind.relaxes", () => {
  const baseOf = () => ({ action: "external_directory", effect: "ask" as const, resources: [`${extra}/*`], tool: "grep", folders: [extra], named: false })

  test("an agent's default ask for a read tool inside a recorded folder is let through", () => {
    for (const tool of ["read", "grep", "glob", "list"]) expect(ProjectsBind.relaxes({ ...baseOf(), tool }), tool).toBe(true)
  })

  test("a deny is never weakened, and an allow needs nothing", () => {
    expect(ProjectsBind.relaxes({ ...baseOf(), effect: "deny" })).toBe(false)
    expect(ProjectsBind.relaxes({ ...baseOf(), effect: "allow" })).toBe(false)
  })

  test("a rule the user wrote for that path stays an ask", () => {
    expect(ProjectsBind.relaxes({ ...baseOf(), named: true })).toBe(false)
  })

  test("an edit, a write, a cd, a patch and an unknown caller are not relaxed", () => {
    for (const tool of ["edit", "write", "patch", "cd", "shell", "execute", undefined]) expect(ProjectsBind.relaxes({ ...baseOf(), tool }), String(tool)).toBe(false)
  })

  test("another action, a path outside the folders and a session with none are not relaxed", () => {
    expect(ProjectsBind.relaxes({ ...baseOf(), action: "edit" })).toBe(false)
    expect(ProjectsBind.relaxes({ ...baseOf(), resources: [`${stranger}/*`] })).toBe(false)
    expect(ProjectsBind.relaxes({ ...baseOf(), folders: [] })).toBe(false)
  })
})
