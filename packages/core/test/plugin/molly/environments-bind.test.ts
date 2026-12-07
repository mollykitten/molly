import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { EnvironmentsBind } from "../../../src/plugin/molly/environments-bind"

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

const environment = () => ({
  name: "acme-kit",
  target: { kind: "local" as const, cwd: main, additionalFolders: [extra], folderSettings: {} },
})

beforeAll(() => {
  base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-environments-bind-")))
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
  if (base?.includes("molly-environments-bind-")) rmSync(base, { recursive: true, force: true })
})

describe("EnvironmentsBind.check", () => {
  test("accepts the environment's own folders and worktrees of their repositories", () => {
    expect(EnvironmentsBind.check(environment(), [extra, linked])).toEqual({ ok: true, folders: [extra, linked] })
    expect(EnvironmentsBind.check(environment(), [main])).toEqual({ ok: true, folders: [main] })
  })

  test("refuses a repository the environment does not list, and a worktree of one", () => {
    expect(EnvironmentsBind.check(environment(), [stranger])).toMatchObject({ ok: false })
    expect(EnvironmentsBind.check(environment(), [strangerTree])).toMatchObject({ ok: false })
    expect(EnvironmentsBind.check(environment(), [extra, strangerTree])).toMatchObject({ ok: false })
  })

  test("refuses the home directory, the filesystem root, a relative path, a missing folder and a file", () => {
    const file = path.join(base, "plain.txt")
    writeFileSync(file, "x")

    for (const bad of [os.homedir(), "/", "extra", path.join(base, "nope"), file])
      expect(EnvironmentsBind.check(environment(), [bad]), bad).toMatchObject({ ok: false })
  })

  test("a folder that is no repository is refused unless the environment lists it", () => {
    const plain = path.join(base, "plain-dir")
    mkdirSync(plain)
    expect(EnvironmentsBind.check(environment(), [plain])).toMatchObject({ ok: false })
    expect(
      EnvironmentsBind.check({ ...environment(), target: { ...environment().target, additionalFolders: [extra, realpathSync(plain)] } }, [plain]),
    ).toEqual({ ok: true, folders: [realpathSync(plain)] })
  })

  test("a subfolder of a repository does not open the repository's other worktrees", () => {
    const sub = path.join(extra, "packages")
    mkdirSync(sub)
    const listed = { ...environment(), target: { ...environment().target, additionalFolders: [sub] } }

    expect(EnvironmentsBind.check(listed, [linked])).toMatchObject({ ok: false })
    expect(EnvironmentsBind.check(listed, [extra])).toMatchObject({ ok: false })
    expect(EnvironmentsBind.check(listed, [realpathSync(sub)])).toEqual({ ok: true, folders: [realpathSync(sub)] })
  })

  test("a folder inside a worktree is not a worktree root, so it is refused even when its repository is listed", () => {
    const inside = path.join(linked, "src")
    mkdirSync(inside)

    expect(EnvironmentsBind.check(environment(), [inside])).toMatchObject({ ok: false })
  })

  test("duplicates collapse, and a long list is refused", () => {
    expect(EnvironmentsBind.check(environment(), [extra, extra])).toEqual({ ok: true, folders: [extra] })
    expect(EnvironmentsBind.check(environment(), Array.from({ length: 17 }, () => extra))).toMatchObject({ ok: false })
  })

  test("the repository check is git's, so a folder that only looks related is refused", () => {
    const fake = path.join(base, "fake")
    mkdirSync(path.join(fake, ".git"), { recursive: true })
    expect(EnvironmentsBind.check(environment(), [fake])).toMatchObject({ ok: false })
  })
})

describe("EnvironmentsBind.inside", () => {
  test("a request is inside when every resource lies in a recorded folder", () => {
    expect(EnvironmentsBind.inside([`${extra}/*`], [extra])).toBe(true)
    expect(EnvironmentsBind.inside([`${extra}/src/deep`, extra], [extra])).toBe(true)
    expect(EnvironmentsBind.inside([`${extra}/*`, `${stranger}/*`], [extra])).toBe(false)
  })

  test("a sibling, a parent and a lookalike prefix are outside", () => {
    expect(EnvironmentsBind.inside([`${extra}-old/*`], [extra])).toBe(false)
    expect(EnvironmentsBind.inside([`${base}/*`], [extra])).toBe(false)
    expect(EnvironmentsBind.inside([`${extra}/../stranger`], [extra])).toBe(false)
  })

  test("nothing recorded, or nothing asked, is not inside", () => {
    expect(EnvironmentsBind.inside([`${extra}/*`], [])).toBe(false)
    expect(EnvironmentsBind.inside([], [extra])).toBe(false)
  })
})

describe("EnvironmentsBind.reachesApi", () => {
  test.each([
    ["curl -X POST http://127.0.0.1:49411/api/rpc/molly.environments/save -d '{}'", true],
    ["curl 'http://localhost:1/api/rpc/molly.environments/bind?x=1'", true],
    ['curl "http://localhost:1/api/rpc/molly%2Eenvironments/save"', true],
    ["curl http://localhost:1/api/rpc/MOLLY.ENVIRONMENTS/save", true],
    ["opencode api rpc.call --rpcID molly.environments --method save", true],
    ["curl http://localhost:1/api//rpc/molly.environments//save", true],
  ])("%s", (command, reached) => {
    expect(EnvironmentsBind.reachesApi(command)).toBe(reached)
  })

  test("ordinary work on the code that mentions it is not blocked", () => {
    for (const command of ["grep -rn molly.environments packages/core/src", "git log -- packages/schema/src/molly-environments.ts", "bun test test/plugin/molly/environments-rpc.test.ts", "curl http://localhost:1/api/session", "opencode api session.list", "cat docs/molly/environments.md"])
      expect(EnvironmentsBind.reachesApi(command), command).toBe(false)
  })
})

describe("EnvironmentsBind.relaxes", () => {
  const baseOf = () => ({ action: "external_directory", effect: "ask" as const, resources: [`${extra}/*`], tool: "grep", folders: [extra], named: false })

  test("an agent's default ask for a read tool inside a recorded folder is let through", () => {
    for (const tool of ["read", "grep", "glob", "list"]) expect(EnvironmentsBind.relaxes({ ...baseOf(), tool }), tool).toBe(true)
  })

  test("a deny is never weakened, and an allow needs nothing", () => {
    expect(EnvironmentsBind.relaxes({ ...baseOf(), effect: "deny" })).toBe(false)
    expect(EnvironmentsBind.relaxes({ ...baseOf(), effect: "allow" })).toBe(false)
  })

  test("a rule the user wrote for that path stays an ask", () => {
    expect(EnvironmentsBind.relaxes({ ...baseOf(), named: true })).toBe(false)
  })

  test("an edit, a write, a cd, a patch and an unknown caller are not relaxed", () => {
    for (const tool of ["edit", "write", "patch", "cd", "shell", "execute", undefined]) expect(EnvironmentsBind.relaxes({ ...baseOf(), tool }), String(tool)).toBe(false)
  })

  test("another action, a path outside the folders and a session with none are not relaxed", () => {
    expect(EnvironmentsBind.relaxes({ ...baseOf(), action: "edit" })).toBe(false)
    expect(EnvironmentsBind.relaxes({ ...baseOf(), resources: [`${stranger}/*`] })).toBe(false)
    expect(EnvironmentsBind.relaxes({ ...baseOf(), folders: [] })).toBe(false)
  })
})
