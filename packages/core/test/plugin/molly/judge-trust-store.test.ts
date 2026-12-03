import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { JudgeProfile } from "@opencode/core/plugin/molly/judge-profile"
import { JudgeTrust } from "@opencode/core/plugin/molly/judge-trust"

// The approval store is written under MOLLY_HOME, which here is a temporary directory, never ~/.molly.
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-trust-store-")))
const previous = process.env.MOLLY_HOME
process.env.MOLLY_HOME = path.join(tmp, "home")
afterAll(() => {
  if (previous === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = previous
  rmSync(tmp, { recursive: true, force: true })
})

const project = (name: string) => {
  const directory = path.join(tmp, name)
  mkdirSync(path.join(directory, ".molly"), { recursive: true })
  writeFileSync(path.join(directory, ".molly", "verify.json"), JSON.stringify({ commands: [{ name, run: `echo ${name}` }] }))
  return directory
}

describe("the approval store", () => {
  test("parallel approvals of different projects all land", async () => {
    const directories = Array.from({ length: 12 }, (_, index) => project(`p${index}`))
    await Promise.all(directories.map((directory) => Effect.runPromise(JudgeProfile.trust(directory))))
    const store = JudgeTrust.parse(readFileSync(JudgeProfile.trustFile(), "utf8"))
    expect(Object.keys(store).sort()).toEqual(directories.map((directory) => realpathSync(directory)).sort())
    // No temporary file is left beside it.
    expect(readdirSync(path.dirname(JudgeProfile.trustFile())).filter((name) => name.endsWith(".tmp"))).toEqual([])
  })

  test("the store is private: 0600 in a 0700 directory", () => {
    if (process.platform === "win32") return
    expect(statSync(JudgeProfile.trustFile()).mode & 0o777).toBe(0o600)
    expect(statSync(path.dirname(JudgeProfile.trustFile())).mode & 0o777).toBe(0o700)
  })
})
