// Pure reading of a command's output for the live turn: the last lines to show under the step, and, when the command is a
// test run the reader knows, how far it got. No Solid, no i18n.

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

// A carriage return redraws the line it is on: what stays is the text after the last one.
const redraw = (line: string) => line.slice(line.lastIndexOf("\r") + 1)

/** The output as plain lines: colors stripped, redrawn lines settled, blank lines dropped. */
export function outputLines(output: string): string[] {
  return output
    .replace(ANSI, "")
    .split("\n")
    .map((line) => redraw(line).trimEnd())
    .filter((line) => line.trim() !== "")
}

/** The last `count` lines of the output, for the live tail of a running command. */
export function tailOf(output: string | undefined, count = 2): string[] {
  return output ? outputLines(output).slice(-count) : []
}

const PASS = /^\s*(?:\(pass\)|✓|✔|√)\s+/

const FAIL = /^\s*(?:\(fail\)|✗|✕|×)\s+/

/**
 * The last lines of the output with the tests a runner reported marked: the runner's own sign ("(pass)", "✓") gives way to
 * the mark the view draws, and a Go or Cargo result keeps its words.
 */
export function markedTail(output: string | undefined, count = 2): { text: string; mark?: "pass" | "fail" }[] {
  return tailOf(output, count).map((line) => {
    if (PASS.test(line)) return { text: line.replace(PASS, ""), mark: "pass" }

    if (FAIL.test(line)) return { text: line.replace(FAIL, ""), mark: "fail" }

    if (/^\s*--- PASS:|\.\.\. ok$/.test(line)) return { text: line.trim(), mark: "pass" }

    if (/^\s*--- FAIL:|\.\.\. FAILED$/.test(line)) return { text: line.trim(), mark: "fail" }

    return { text: line }
  })
}

export type TestRunner = "bun" | "vitest" | "jest" | "pytest" | "go" | "cargo"

/** How far a test run got: what passed and failed so far, and the total once the runner has said it. */
export type TestProgress = { runner: TestRunner; passed: number; failed: number; total?: number }

type Reader = {
  runner: TestRunner
  /** The command starts this runner. */
  command: RegExp
  /** Or its output says so, for a script (`bun run test`, `make test`) that hides the runner. */
  banner: RegExp
  read: (lines: readonly string[]) => Omit<TestProgress, "runner">
}

const count = (lines: readonly string[], pattern: RegExp) => lines.filter((line) => pattern.test(line)).length

const lastMatch = (lines: readonly string[], pattern: RegExp) => {
  for (let index = lines.length - 1; index >= 0; index--) {
    const match = pattern.exec(lines[index])

    if (match) return match
  }

  return undefined
}

const int = (value: string | undefined) => (value === undefined ? undefined : Number(value))

const READERS: readonly Reader[] = [
  {
    runner: "bun",
    command: /\bbun\s+test\b/,
    banner: /^bun test v\d/,
    read: (lines) => {
      const passed = count(lines, /^\s*(\(pass\)|✓)\s/)
      const failed = count(lines, /^\s*(\(fail\)|✗)\s/)
      const ran = lastMatch(lines, /^Ran (\d+) tests?\b/)
      const pass = lastMatch(lines, /^\s*(\d+) pass\b/)
      const fail = lastMatch(lines, /^\s*(\d+) fail\b/)

      return {
        passed: int(pass?.[1]) ?? passed,
        failed: int(fail?.[1]) ?? failed,
        total: int(ran?.[1]),
      }
    },
  },
  {
    runner: "vitest",
    command: /\bvitest\b/,
    banner: /^\s*RUN\s+v\d.*$/,
    read: (lines) => {
      // A finished file: "✓ src/a.test.ts (3 tests) 5ms", or "❯ src/b.test.ts (4 tests | 1 failed)".
      let passed = 0
      let failed = 0

      for (const line of lines) {
        const file = /^\s*[✓❯×]\s+\S+\s+\((\d+) tests?(?: \| (\d+) failed)?/.exec(line)

        if (!file) continue
        const fails = int(file[2]) ?? (/^\s*×/.test(line) ? Number(file[1]) : 0)
        passed += Number(file[1]) - fails
        failed += fails
      }

      const summary = lastMatch(lines, /^\s*Tests\s+(.+)\((\d+)\)\s*$/)

      if (!summary) return { passed, failed }

      return {
        passed: int(/(\d+) passed/.exec(summary[1])?.[1]) ?? 0,
        failed: int(/(\d+) failed/.exec(summary[1])?.[1]) ?? 0,
        total: Number(summary[2]),
      }
    },
  },
  {
    runner: "jest",
    command: /\bjest\b/,
    banner: /^(PASS|FAIL) \S/,
    read: (lines) => {
      const summary = lastMatch(lines, /^Tests:\s+(.+?(\d+) total)/)

      if (summary) {
        return {
          passed: int(/(\d+) passed/.exec(summary[1])?.[1]) ?? 0,
          failed: int(/(\d+) failed/.exec(summary[1])?.[1]) ?? 0,
          total: Number(summary[2]),
        }
      }

      return { passed: count(lines, /^\s*[✓√]\s/), failed: count(lines, /^\s*[✕×]\s/) }
    },
  },
  {
    runner: "pytest",
    command: /\b(pytest|py\.test)\b/,
    banner: /^=+ test session starts =+$/,
    read: (lines) => {
      // "collected 4 items", or with -v "collecting ... collected 4 items".
      const collected = lastMatch(lines, /\bcollected (\d+) items?\b/)
      const summary = lastMatch(lines, /^=+ (.*\b(?:passed|failed|error)\b.*) in [\d.]+s/)

      if (summary) {
        const passed = int(/(\d+) passed/.exec(summary[1])?.[1]) ?? 0
        const failed = (int(/(\d+) failed/.exec(summary[1])?.[1]) ?? 0) + (int(/(\d+) errors?/.exec(summary[1])?.[1]) ?? 0)

        return { passed, failed, total: int(collected?.[1]) ?? passed + failed }
      }

      let passed = 0
      let failed = 0

      for (const line of lines) {
        // Verbose: "tests/test_a.py::test_x PASSED [ 10%]"; quiet: "tests/test_a.py ..F. [ 45%]".
        const verbose = /::\S+\s+(PASSED|FAILED|ERROR)\b/.exec(line)

        if (verbose) {
          if (verbose[1] === "PASSED") passed++
          else failed++

          continue
        }

        const dots = /^\S+\.py\s+([.FEsx]+)(?:\s+\[\s*\d+%\])?$/.exec(line)

        if (!dots) continue
        passed += count(Array.from(dots[1]), /\./)
        failed += count(Array.from(dots[1]), /[FE]/)
      }

      return { passed, failed, total: int(collected?.[1]) }
    },
  },
  {
    runner: "go",
    command: /\bgo\s+test\b/,
    banner: /^=== RUN\s/,
    read: (lines) => ({ passed: count(lines, /^\s*--- PASS:/), failed: count(lines, /^\s*--- FAIL:/) }),
  },
  {
    runner: "cargo",
    command: /\bcargo\s+(test|nextest)\b/,
    banner: /^running \d+ tests?$/,
    read: (lines) => {
      // Every test binary says how many it runs before it starts: the total grows as they come.
      const total = lines.reduce((sum, line) => sum + (int(/^running (\d+) tests?$/.exec(line)?.[1]) ?? 0), 0)

      return {
        passed: count(lines, /^test \S.* \.\.\. ok$/),
        failed: count(lines, /^test \S.* \.\.\. FAILED$/),
        total: total || undefined,
      }
    },
  },
]

/**
 * How far a test run got, when the command or its output names a runner this knows (bun test, vitest, jest, pytest, go
 * test, cargo test); nothing for any other command. The counts come from the whole output, and the runner's own summary,
 * once it prints one, has the last word.
 */
export function testProgress(command: string | undefined, output: string | undefined): TestProgress | undefined {
  const lines = output ? outputLines(output) : []

  const reader =
    READERS.find((item) => command !== undefined && item.command.test(command)) ??
    READERS.find((item) => lines.some((line) => item.banner.test(line)))

  if (!reader) return undefined

  return readWith(reader, lines)
}

function readWith(reader: Reader, lines: readonly string[]): TestProgress {
  const progress = reader.read(lines)

  // A total the counts already passed is wrong (a second binary, a retry): it says nothing then.
  const total = progress.total !== undefined && progress.total >= progress.passed + progress.failed ? progress.total : undefined

  return { runner: reader.runner, passed: progress.passed, failed: progress.failed, total }
}

/** The fraction of the run that is done, 0 to 1, or nothing while the total is unknown. */
export function testFraction(progress: TestProgress): number | undefined {
  if (!progress.total) return undefined

  return Math.min(1, (progress.passed + progress.failed) / progress.total)
}

/** What a running command's progress has come to so far, across the reads of its output. */
export type FollowedProgress = {
  /** The start of the output last read: when it changes, the window slid past the start of the run. */
  head: string
  /** The end of the output last read, up to its last full line: where the next read's new lines start. */
  seam: string
  /** Where that seam ends in the output last read. The window only loses its start, so the seam ends here or earlier in the next. */
  end: number
  /** The window lost the start of the run, so the counts go on from the new lines alone. */
  cut: boolean
  progress: TestProgress | undefined
}

const HEAD = 64

const SEAM = 256

function seamOf(output: string) {
  const end = output.lastIndexOf("\n") + 1

  return { seam: output.slice(Math.max(0, end - SEAM), end), end }
}

/**
 * The progress of a running command across the reads of its output. The caller sees only the last part of a long output (the
 * follower keeps a tail of it), so the lines that gave the total and the early passes fall out of the window as the run goes on.
 * Once the start is gone, a read counts only the full lines that came after the previous read and adds them to what was counted;
 * a runner's summary still has the last word. A total, once seen, stays, and passed and failed never drop. With the start gone
 * and no total ever seen, the total stays unknown, so no fraction is drawn from a part of the run.
 */
export function followProgress(previous: FollowedProgress | undefined, command: string | undefined, output: string | undefined): FollowedProgress {
  const text = output ?? ""
  const head = text.slice(0, HEAD)
  const { seam, end } = seamOf(text)
  const slid = previous !== undefined && previous.head !== "" && !text.startsWith(previous.head)
  const cut = (previous?.cut ?? false) || slid
  const before = previous?.progress

  if (!cut) return { head, seam, end, cut, progress: testProgress(command, output) }

  const reader = READERS.find((item) => item.runner === before?.runner)

  if (!before || !reader) return { head, seam, end, cut, progress: before }
  // Where the previous read ended: its seam, at the place it ended or earlier, as the window only loses its start. The last such
  // place, so output that repeats itself (a parametrized test's lines) never counts a line twice; at worst it misses a few.
  // Not found: more came between two reads than the window holds, and those lines are lost.
  const at = previous?.seam ? text.lastIndexOf(previous.seam, previous.end - previous.seam.length) : -1

  if (at < 0) return { head, seam, end, cut, progress: before }
  const fresh = text.slice(at + (previous?.seam.length ?? 0), text.lastIndexOf("\n") + 1)
  const added = readWith(reader, outputLines(fresh))

  // A summary in the new lines (it carries the total) says how the whole run went; cargo's totals are per test binary and add up.
  if (added.total !== undefined && reader.runner !== "cargo") {
    return { head, seam, end, cut, progress: { ...added, passed: Math.max(added.passed, before.passed), failed: Math.max(added.failed, before.failed) } }
  }

  const total = reader.runner === "cargo" && added.total !== undefined ? (before.total ?? 0) + added.total : before.total

  return {
    head,
    seam,
    end,
    cut,
    progress: { runner: before.runner, passed: before.passed + added.passed, failed: before.failed + added.failed, total },
  }
}
