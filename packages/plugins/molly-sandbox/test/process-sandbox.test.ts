import { afterEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { processSandbox } from "../src/process-sandbox"
import { writeSessionFamily } from "../src/session-family"
import { writeSessionMode } from "../src/session-mode"

// A process the server starts for a session itself (a formatter) gets the profile that session's shell commands run under.

const darwin = process.platform === "darwin"
const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const setup = (config?: unknown) => {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-process-sandbox-")))
  made.push(base)
  const home = path.join(base, "home")
  const root = path.join(base, "work")
  mkdirSync(root, { recursive: true })
  mkdirSync(path.join(home, ".molly", "sandbox"), { recursive: true })
  if (config !== undefined) writeFileSync(path.join(home, ".molly", "sandbox", "config.json"), JSON.stringify(config))
  const env = { MOLLY_HOME: path.join(home, ".molly") }
  return { base, home, root, env }
}

describe("processSandbox", () => {
  test("is off only when the sandbox is off for every agent", () => {
    const { home, root, env } = setup({ mode: "off" })
    expect(processSandbox({ root, env, home, platform: "darwin" }).kind).toBe("off")
  })

  test("an agent with the sandbox on keeps it on for a formatter, whatever the top level says", () => {
    // The formatter cannot tell which agent wrote the file, so it takes the strictest settings, never the widest.
    const { home, root, env } = setup({ mode: "off", agents: { build: { mode: "on" } } })
    expect(processSandbox({ root, env, home, platform: "darwin" }).kind).toBe("profile")
  })

  test("is refused where there is no backend", () => {
    const { home, root, env } = setup()
    const result = processSandbox({ root, env, home, platform: "linux" })
    expect(result.kind).toBe("refused")
    if (result.kind === "refused") expect(result.reason).toContain("no sandbox backend for linux")
  })

  test("is refused for a worktree that is the home directory", () => {
    const { home, env } = setup()
    const result = processSandbox({ root: home, env, home, platform: "darwin" })
    expect(result.kind).toBe("refused")
    if (result.kind === "refused") expect(result.reason).toContain("home directory")
  })

  test("is refused, with the reason, for a folder name the profile cannot hold", () => {
    const { base, home, env } = setup()
    const odd = path.join(base, "odd\nname")
    mkdirSync(odd)
    const result = processSandbox({ root: odd, env, home, platform: "darwin" })
    expect(result.kind).toBe("refused")
    if (result.kind === "refused") expect(result.reason).toContain("could not set up the sandbox")
  })

  test.skipIf(!darwin)("the profile is the shell's: writes only in the worktree and the temp folders, credentials closed", () => {
    const { home, root, env } = setup()
    const result = processSandbox({ root, env, home, platform: "darwin" })
    expect(result.kind).toBe("profile")
    if (result.kind !== "profile") return
    const profile = readFileSync(result.profile, "utf8")
    expect(profile).toContain("(deny file-write*)")
    expect(profile).toContain(`(subpath "${root}")`)
    expect(profile).toContain(`(deny file-read* (subpath "${path.join(home, ".ssh")}"))`)
    // The profile is a read-only file in the folder the profile itself keeps every command out of.
    expect(result.profile.startsWith(path.join(env.MOLLY_HOME, "sandbox", "profiles"))).toBe(true)
    expect(profile).toContain(`(subpath "${path.join(env.MOLLY_HOME, "sandbox")}"`)
  })

  test.skipIf(!darwin)("a sub-session's profile keeps it out of its parent's folders", () => {
    const { base, home, root, env } = setup()
    const parent = path.join(base, "parent")
    mkdirSync(parent)
    writeSessionFamily({ sessionID: "ses_ps_child", parent: "ses_ps_parent", keepOut: [parent], env, home })
    const result = processSandbox({ sessionID: "ses_ps_child", root, env, home, platform: "darwin" })
    expect(result.kind).toBe("profile")
    if (result.kind !== "profile") return
    expect(readFileSync(result.profile, "utf8")).toContain(`(deny file-write* (subpath "${parent}"))`)
  })

  test.skipIf(!darwin)("a session in Plan mode gets the read-only profile, with no network", () => {
    const { home, root, env } = setup()
    writeSessionMode({ sessionID: "ses_ps_plan", mode: "plan", env, home })
    const result = processSandbox({ sessionID: "ses_ps_plan", root, env, home, platform: "darwin" })
    expect(result.kind).toBe("profile")
    if (result.kind !== "profile") return
    expect(result.plan).toBe(true)
    expect(result.network).toBe(false)
    expect(readFileSync(result.profile, "utf8")).toContain("(deny network*)")
  })

  test.skipIf(!darwin)("the same settings give the same profile file (content-addressed, nothing piles up)", () => {
    const { home, root, env } = setup()
    const first = processSandbox({ root, env, home, platform: "darwin" })
    const second = processSandbox({ root, env, home, platform: "darwin" })
    expect(first.kind === "profile" && second.kind === "profile" && first.profile === second.profile).toBe(true)
  })
})
