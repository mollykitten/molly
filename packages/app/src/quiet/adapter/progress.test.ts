import { describe, expect, test } from "bun:test"
import { followProgress, outputLines, tailOf, testFraction, testProgress, type FollowedProgress } from "./progress"

describe("tailOf", () => {
  test("keeps the last two lines, without colors or blank lines", () => {
    expect(tailOf("one\n\u001b[32mtwo\u001b[0m\n\nthree\n")).toEqual(["two", "three"])
  })

  test("a redrawn line keeps what was drawn last", () => {
    expect(outputLines("Downloading 10%\rDownloading 80%\rDone\nnext")).toEqual(["Done", "next"])
  })

  test("nothing for no output", () => {
    expect(tailOf(undefined)).toEqual([])
    expect(tailOf("")).toEqual([])
  })
})

describe("testProgress", () => {
  test("any other command is no test run", () => {
    expect(testProgress("ls -la", "total 4\nfile")).toBeUndefined()
    expect(testProgress(undefined, undefined)).toBeUndefined()
  })

  test("bun test counts passes as they come and takes the total from its summary", () => {
    const running = ["bun test v1.4.4", "", "auth/session.test.ts:", "(pass) refresh [0.2ms]", "(pass) expiry", "(fail) oauth"]
    expect(testProgress("bun test auth", running.join("\n"))).toEqual({ runner: "bun", passed: 2, failed: 1, total: undefined })

    const done = [...running, "", " 213 pass", " 1 fail", "Ran 214 tests across 30 files. [1.20s]"]
    expect(testProgress("bun test", done.join("\n"))).toEqual({ runner: "bun", passed: 213, failed: 1, total: 214 })
  })

  test("a script that runs bun test is known by its banner", () => {
    expect(testProgress("bun run test", "bun test v1.4.4\n(pass) a")).toMatchObject({ runner: "bun", passed: 1 })
  })

  test("vitest counts finished files and its summary has the last word", () => {
    const running = [" RUN  v3.2.0 /repo", " ✓ src/a.test.ts (3 tests) 5ms", " ❯ src/b.test.ts (4 tests | 1 failed) 9ms"]
    expect(testProgress("npx vitest run", running.join("\n"))).toEqual({ runner: "vitest", passed: 6, failed: 1, total: undefined })

    const done = [...running, " Test Files  1 failed | 1 passed (2)", "      Tests  1 failed | 6 passed (7)"]
    expect(testProgress("npx vitest run", done.join("\n"))).toEqual({ runner: "vitest", passed: 6, failed: 1, total: 7 })
  })

  test("jest reads its summary line", () => {
    const output = ["PASS src/a.test.js", "  ✓ adds (3 ms)", "Tests:       1 failed, 12 passed, 13 total"]
    expect(testProgress("npx jest", output.join("\n"))).toEqual({ runner: "jest", passed: 12, failed: 1, total: 13 })
  })

  test("pytest knows the total once it has collected, and counts the dots", () => {
    const output = ["============ test session starts ============", "collected 10 items", "", "tests/test_a.py ..F.  [ 40%]"]
    const progress = testProgress("python -m pytest", output.join("\n"))
    expect(progress).toEqual({ runner: "pytest", passed: 3, failed: 1, total: 10 })
    expect(testFraction(progress!)).toBeCloseTo(0.4)
  })

  test("pytest verbose lines and the final summary", () => {
    const output = ["collected 3 items", "tests/test_a.py::test_x PASSED [ 33%]", "tests/test_a.py::test_y FAILED [ 66%]"]
    expect(testProgress("pytest -v", output.join("\n"))).toEqual({ runner: "pytest", passed: 1, failed: 1, total: 3 })
    expect(testProgress("pytest", [...output, "===== 2 passed, 1 failed in 0.12s ====="].join("\n"))).toEqual({
      runner: "pytest",
      passed: 2,
      failed: 1,
      total: 3,
    })
  })

  test("go test has no total", () => {
    const output = ["=== RUN   TestA", "--- PASS: TestA (0.00s)", "--- FAIL: TestB (0.01s)"]
    const progress = testProgress("go test ./...", output.join("\n"))
    expect(progress).toEqual({ runner: "go", passed: 1, failed: 1, total: undefined })
    expect(testFraction(progress!)).toBeUndefined()
  })

  test("cargo test adds up the totals of its binaries", () => {
    const output = ["running 2 tests", "test a::one ... ok", "test a::two ... FAILED", "running 1 test", "test b::three ... ok"]
    expect(testProgress("cargo test", output.join("\n"))).toEqual({ runner: "cargo", passed: 2, failed: 1, total: 3 })
  })

  test("a total the counts already passed is dropped", () => {
    expect(testProgress("bun test", "(pass) a\n(pass) b\nRan 1 tests across 1 files.")?.total).toBeUndefined()
  })
})

// Real output, captured through a pipe as the shell tool reads it (no terminal), in `progress-samples/`: bun 1.4.4,
// pytest 8.4, go 1.2x. Each is read whole and cut where the run would still be going.
describe("real runner output", () => {
  const sample = (name: string) => Bun.file(new URL(`./progress-samples/${name}.txt`, import.meta.url)).text()

  const upTo = (output: string, line: string) => output.slice(0, output.indexOf(line) + line.length)

  test("bun test into a pipe prints no passes, only what fails, then its summary", async () => {
    const output = await sample("bun")

    expect(testProgress("bun test", upTo(output, "(fail) tunnel > keeps the route"))).toEqual({
      runner: "bun",
      passed: 0,
      failed: 1,
      total: undefined,
    })
    // A skipped test counts in "Ran 5 tests" but neither passed nor failed.
    expect(testProgress("bun test", output)).toEqual({ runner: "bun", passed: 3, failed: 1, total: 5 })
  })

  test("pytest says its total before the first test, in dots or, with -v, a line per test", async () => {
    const dots = await sample("pytest")
    expect(testProgress("pytest", upTo(dots, "collected 4 items"))).toEqual({ runner: "pytest", passed: 0, failed: 0, total: 4 })
    expect(testProgress("pytest", upTo(dots, "test_tunnel.py ..F."))).toEqual({ runner: "pytest", passed: 3, failed: 1, total: 4 })
    expect(testProgress("pytest", dots)).toEqual({ runner: "pytest", passed: 3, failed: 1, total: 4 })

    const verbose = await sample("pytest-v")
    expect(testProgress("python -m pytest -v", upTo(verbose, "test_survives_switches PASSED"))).toEqual({
      runner: "pytest",
      passed: 2,
      failed: 0,
      total: 4,
    })
    expect(testProgress("python -m pytest -v", verbose)).toEqual({ runner: "pytest", passed: 3, failed: 1, total: 4 })
  })

  test("go test -v counts each result and never knows the total", async () => {
    const output = await sample("go-v")

    expect(testProgress("go test -v ./...", upTo(output, "--- PASS: TestSurvivesSwitches"))).toEqual({
      runner: "go",
      passed: 2,
      failed: 0,
    })
    expect(testProgress("go test -v ./...", output)).toEqual({ runner: "go", passed: 2, failed: 1 })
  })
})

describe("followProgress", () => {
  const header = ["============================= test session starts ==============================", "collected 1000 items", ""]
  const pass = (index: number) => `tests/test_big.py::test_case_${String(index).padStart(4, "0")} PASSED [ ${Math.floor(index / 10)}%]`
  const run = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => pass(from + index))

  /** What the follower keeps of the whole output: its last `keep` lines, as a long run pushes the start out. */
  const window = (lines: readonly string[], keep: number) => lines.slice(Math.max(0, lines.length - keep)).join("\n") + "\n"

  const follow = (reads: readonly string[]) =>
    reads.reduce<FollowedProgress | undefined>((previous, output) => followProgress(previous, "pytest -v", output), undefined)!

  test("while the window holds the whole run, it reads like testProgress", () => {
    const output = [...header, ...run(0, 30)].join("\n") + "\n"
    expect(follow([output]).progress).toEqual({ runner: "pytest", passed: 30, failed: 0, total: 1000 })
  })

  test("once the start falls out of the window, the total stays and the passes keep growing from the new lines", () => {
    const all = [...header, ...run(0, 400)]
    const reads = [window(all.slice(0, 103), 200), window(all.slice(0, 253), 200), window(all.slice(0, 403), 200)]
    const followed = follow(reads)

    expect(followed.cut).toBe(true)
    expect(followed.progress).toEqual({ runner: "pytest", passed: 400, failed: 0, total: 1000 })
    // A read of the last window alone has lost both.
    expect(testProgress("pytest -v", reads[2])).toEqual({ runner: "pytest", passed: 200, failed: 0, total: undefined })
  })

  test("counts never drop, also when more came between two reads than the window holds", () => {
    const all = [...header, ...run(0, 900)]
    const followed = follow([window(all.slice(0, 103), 200), window(all.slice(0, 903), 200)])

    expect(followed.progress).toEqual({ runner: "pytest", passed: 100, failed: 0, total: 1000 })
  })

  test("a cut window with no total seen gives no total, so no fraction", () => {
    const lines = ["bun test v1.4.4", ...Array.from({ length: 300 }, (_, index) => `(pass) case ${index}`)]

    const followed = [window(lines.slice(0, 101), 100), window(lines.slice(0, 171), 100)].reduce<FollowedProgress | undefined>(
      (previous, output) => followProgress(previous, "bun test", output),
      undefined,
    )

    expect(followed?.progress).toEqual({ runner: "bun", passed: 170, failed: 0, total: undefined })
    expect(testFraction(followed!.progress!)).toBeUndefined()
  })

  test("output that repeats itself never counts a line twice: the seam is found where the last read ended, not earlier", () => {
    // A parametrized test prints the same five lines over and over, so the end of one read turns up many times in the next.
    const lines = ["bun test v1.4.4", ...Array.from({ length: 300 }, (_, index) => `(pass) retry > attempt ${index % 5}`)]

    const followed = [window(lines.slice(0, 100), 100), window(lines.slice(0, 103), 100), window(lines.slice(0, 106), 100)].reduce<
      FollowedProgress | undefined
    >((previous, output) => followProgress(previous, "bun test", output), undefined)

    expect(followed?.cut).toBe(true)
    expect(followed?.progress).toEqual({ runner: "bun", passed: 105, failed: 0, total: undefined })
  })

  test("the runner's summary has the last word", () => {
    const all = [...header, ...run(0, 300)]
    const end = [...all, "======================== 999 passed, 1 failed in 12.00s ========================"]
    const followed = follow([window(all.slice(0, 103), 200), window(all, 200), window(end, 200)])

    expect(followed.progress).toEqual({ runner: "pytest", passed: 999, failed: 1, total: 1000 })
  })
})
