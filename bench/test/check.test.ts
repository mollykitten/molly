import { afterAll, describe, expect, test } from "bun:test"
import { checkAnswer, checkCommand, runCheck } from "../src/check"
import { blobHash, createSnapshot } from "../src/snapshot"
import { cleanup, makeRepo, makeTask, tmp, write } from "./helpers"

afterAll(cleanup)

describe("checkAnswer", () => {
  test("passes when every pattern matches, ignoring case", () => {
    expect(checkAnswer({ type: "answer", all: ["port 5000", "tcp"] }, "It listens on PORT 5000 over TCP.").pass).toBe(true)
  })
  test("fails on a missing or forbidden pattern and says which", () => {
    const r = checkAnswer({ type: "answer", all: ["alpha", "beta"], none: ["gamma"] }, "alpha and gamma")
    expect(r.pass).toBe(false)
    expect(r.log).toContain("missing: /beta/i")
    expect(r.log).toContain("forbidden but present: /gamma/i")
  })
  test("an empty answer never passes", () => {
    expect(checkAnswer({ type: "answer", all: [".*"] }, "  ").pass).toBe(false)
  })
})

describe("checkCommand", () => {
  test("overlay files come from the fix commit and the command decides", async () => {
    const { repo, base, fix } = makeRepo()
    const sha256 = await blobHash(repo, fix, "check.sh")
    const task = makeTask({ repo, base, fix, check: { type: "command", run: "sh check.sh", overlay: [{ path: "check.sh", sha256 }] } })
    const dir = tmp()
    await createSnapshot(task, dir)
    const onBase = await checkCommand(task, task.check as never, dir)
    expect(onBase.pass).toBe(false)
    write(dir, "calc.sh", "echo 2\n")
    const patched = await checkCommand(task, task.check as never, dir)
    expect(patched.pass).toBe(true)
  })

  test("an overlay whose hash no longer matches is refused", async () => {
    const { repo, base, fix } = makeRepo()
    const task = makeTask({ repo, base, fix, check: { type: "command", run: "true", overlay: [{ path: "check.sh", sha256: "0".repeat(64) }] } })
    const dir = tmp()
    await createSnapshot(task, dir)
    const r = await checkCommand(task, task.check as never, dir)
    expect(r.pass).toBe(false)
    expect(r.log).toContain("content hash differs")
  })

  test("a check that outlives its timeout fails instead of hanging", async () => {
    const dir = tmp()
    const r = await checkCommand(makeTask(), { type: "command", run: "sleep 30", timeoutSec: 0.3 }, dir)
    expect(r.pass).toBe(false)
    expect(r.log).toContain("timed out")
  })
})

describe("runCheck", () => {
  test("a question task that edited files fails even with a correct answer", async () => {
    const { repo, base } = makeRepo()
    const task = makeTask({ repo, base, category: "question", check: { type: "answer", all: ["yes"] } })
    const dir = tmp()
    await createSnapshot(task, dir)
    expect((await runCheck(task, dir, "yes")).pass).toBe(true)
    write(dir, "README.md", "changed\n")
    const r = await runCheck(task, dir, "yes")
    expect(r.pass).toBe(false)
    expect(r.failure).toBe("modified-files")
  })
})
