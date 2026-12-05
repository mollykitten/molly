import { describe, expect, test } from "bun:test"
import { codeSpans } from "./spans"

describe("codeSpans", () => {
  test("cuts a line at its backtick pairs", () => {
    expect(codeSpans("Auto allowed `git status`")).toEqual([
      { text: "Auto allowed ", code: false },
      { text: "git status", code: true },
    ])
    expect(codeSpans("`a` and `b` end")).toEqual([
      { text: "a", code: true },
      { text: " and ", code: false },
      { text: "b", code: true },
      { text: " end", code: false },
    ])
  })

  test("a line with no pair, or an unpaired backtick, is plain text", () => {
    expect(codeSpans("Auto declined: writes outside the folder")).toEqual([{ text: "Auto declined: writes outside the folder", code: false }])
    expect(codeSpans("odd ` tick")).toEqual([{ text: "odd ` tick", code: false }])
    expect(codeSpans("")).toEqual([])
  })
})
