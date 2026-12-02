import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { loadSummary, renderCompare, resolveRun } from "../src/compare"
import { summarize } from "../src/runner"
import type { RunConfig, TaskResult } from "../src/types"
import { cleanup, tmp } from "./helpers"

afterAll(cleanup)

const config = (label: string, promptSet?: string): RunConfig => ({ label, model: "p/m", bin: "oc", parallel: 1, timeoutSec: 1, promptSet })
const result = (id: string, pass: boolean, durationMs: number, toolCalls: number, input: number): TaskResult => ({
  id,
  pass,
  durationMs,
  checkMs: 0,
  tokens: { input, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  cost: 0,
  toolCalls,
  agentExitCode: 0,
  timedOut: false,
  transcript: "",
  checkLog: "",
})

const A = summarize(config("stock"), "t", [result("a", true, 10_000, 5, 1000), result("b", false, 20_000, 9, 3000), result("c", true, 1000, 1, 100)])
const B = summarize(config("molly", "/x"), "t", [result("a", true, 8000, 4, 900), result("b", true, 25_000, 7, 2500), result("d", true, 500, 1, 50)])

describe("renderCompare", () => {
  const text = renderCompare(A, B)

  test("one row per task with a verdict", () => {
    expect(text).toMatch(/^b\s+FAIL\s+pass.*B better$/m)
    expect(text).toMatch(/^a\s+pass\s+pass.*same$/m)
    expect(text).toMatch(/^c\s+pass\s+-.*only in one run$/m)
  })
  test("totals only cover tasks present in both runs", () => {
    expect(text).toMatch(/TOTAL \(2 common\)\s+1\/2\s+2\/2\s+30s\s+33s\s+14\s+11/)
  })
  test("the header names the prompt of each side", () => {
    expect(text).toContain("A: stock (p/m, stock prompt)")
    expect(text).toContain("B: molly (p/m, molly prompt)")
  })
  test("markdown output is a pipe table", () => {
    const md = renderCompare(A, B, true)
    expect(md).toContain("| task | A | B |")
    expect(md).toContain("| --- |")
  })
})

describe("resolveRun", () => {
  function home() {
    const h = tmp("bench-home-")
    for (const [name, summary] of [["20261202-100000", A], ["20261202-110000", B]] as const) {
      mkdirSync(join(h, "runs", name), { recursive: true })
      writeFileSync(join(h, "runs", name, "summary.json"), JSON.stringify(summary))
    }
    return h
  }
  test("latest, timestamp and label all resolve", () => {
    const h = home()
    expect(resolveRun("latest", h)).toBe(join(h, "runs", "20261202-110000"))
    expect(resolveRun("20261202-100000", h)).toBe(join(h, "runs", "20261202-100000"))
    expect(resolveRun("stock", h)).toBe(join(h, "runs", "20261202-100000"))
    expect(loadSummary(resolveRun("molly", h)).config.label).toBe("molly")
  })
  test("an unknown run is an error", () => {
    expect(() => resolveRun("nope", home())).toThrow('no run called "nope"')
  })
})
