import { describe, expect, test } from "bun:test"
import { ReportContract } from "./contract.js"

describe("ReportContract.parse", () => {
  test("reads the verdict from the first line and keeps the rest as detail", () => {
    expect(ReportContract.parse("done: the cache key lives in cache.ts\n\n- cache.ts:12 key()\n- not checked: tests")).toEqual({
      verdict: "done",
      note: "the cache key lives in cache.ts",
      detail: "- cache.ts:12 key()\n- not checked: tests",
    })
  })

  test("accepts a bare verdict", () => {
    expect(ReportContract.parse("done")).toEqual({ verdict: "done", note: "", detail: "" })
    expect(ReportContract.parse("done\nevidence")).toEqual({ verdict: "done", note: "", detail: "evidence" })
  })

  test("partial carries what is missing and stop carries the question", () => {
    expect(ReportContract.parse("partial: the migration is written, the rollback is not")?.note).toBe(
      "the migration is written, the rollback is not",
    )
    expect(ReportContract.parse("Stop: should the old format stay readable?")).toEqual({
      verdict: "stop",
      note: "should the old format stay readable?",
      detail: "",
    })
  })

  test("tolerates case, markdown emphasis, a dash and leading blank lines", () => {
    expect(ReportContract.parse("\n\n**Done** — all checks pass")).toMatchObject({ verdict: "done", note: "all checks pass" })
    expect(ReportContract.parse("`partial`: tests missing")).toMatchObject({ verdict: "partial", note: "tests missing" })
    expect(ReportContract.parse("> STOP: need the API key name")).toMatchObject({ verdict: "stop" })
  })

  test("rejects a first line that breaks the contract", () => {
    expect(ReportContract.parse("Here is what I found:\ndone")).toBeUndefined()
    expect(ReportContract.parse("Sure! done: yes")).toBeUndefined()
    expect(ReportContract.parse("donee: typo")).toBeUndefined()
    expect(ReportContract.parse("stopping now")).toBeUndefined()
    expect(ReportContract.parse("")).toBeUndefined()
  })

  test("only the first line decides", () => {
    expect(ReportContract.parse("partial: half\ndone: but later")).toMatchObject({ verdict: "partial", note: "half" })
  })
})

describe("ReportContract.parseBackgroundResult", () => {
  const message = [
    `<background-result kind="subagent" sessionID="ses_01" state="idle" description="Find the cache key">`,
    "done: found it",
    "",
    "- cache.ts:12",
    "</background-result>",
  ].join("\n")

  test("reads the attributes and the body", () => {
    expect(ReportContract.parseBackgroundResult(message)).toEqual({
      kind: "subagent",
      sessionID: "ses_01",
      state: "idle",
      description: "Find the cache key",
      body: "done: found it\n\n- cache.ts:12",
    })
  })

  test("returns undefined when the text has no block", () => {
    expect(ReportContract.parseBackgroundResult("done: no wrapper")).toBeUndefined()
  })

  test("reportOf reads the report inside the block, or in bare text", () => {
    expect(ReportContract.reportOf(message)).toMatchObject({ verdict: "done", note: "found it" })
    expect(ReportContract.reportOf("stop: which branch?")).toMatchObject({ verdict: "stop" })
  })
})

describe("ReportContract.instructions", () => {
  test("states the three verdicts", () => {
    for (const verdict of ReportContract.verdicts) expect(ReportContract.instructions).toContain(verdict)
  })
})
