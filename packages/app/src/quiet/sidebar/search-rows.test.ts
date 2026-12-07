import { describe, expect, test } from "bun:test"
import type { MollySidebar } from "@opencode/schema/molly-sidebar"
import { mergeSearch, MAX_ROWS, rowOf } from "./search-rows"

const result = (sessionID: string, overrides: Partial<MollySidebar.Result> = {}): MollySidebar.Result => ({
  sessionID,
  title: `Session ${sessionID}`,
  directory: "/work/app",
  updated: "2026-12-01T10:00:00.000Z",
  archived: false,
  matches: [],
  ...overrides,
})

const output = (results: MollySidebar.Result[], extra: Partial<MollySidebar.SearchOutput> = {}): MollySidebar.SearchOutput => ({
  status: "ready",
  results,
  truncated: false,
  ...extra,
})

const project = (_server: string, directory: string) => directory.split("/").at(-1) ?? directory

describe("rowOf", () => {
  test("a title match marks the title and has no message to jump to", () => {
    const row = rowOf("s", result("a", { title: "Sidebar search", matches: [{ type: "title", time: "2026-12-01T10:00:00.000Z", snippet: "Sidebar search", ranges: [[0, 7]] }] }), () => "app")

    expect(row.titleRanges).toEqual([[0, 7]])
    expect(row.messageID).toBeUndefined()
    expect(row.snippet).toBeUndefined()
    expect(row.key).toBe("s\0a")
  })

  test("a message match carries its line, its ranges and the message to land on", () => {
    const row = rowOf(
      "s",
      result("a", { matches: [{ type: "user", messageID: "msg_1", time: "2026-12-02T10:00:00.000Z", snippet: "find the sidebar", ranges: [[9, 16]] }] }),
      () => "app",
    )

    expect(row.messageID).toBe("msg_1")
    expect(row.snippet).toBe("find the sidebar")
    expect(row.snippetRanges).toEqual([[9, 16]])
    expect(row.titleRanges).toEqual([])
    expect(row.time).toBe(Date.parse("2026-12-02T10:00:00.000Z"))
  })

  test("a title and a message match give both", () => {
    const row = rowOf(
      "s",
      result("a", {
        title: "Sidebar",
        matches: [
          { type: "title", time: "2026-12-01T10:00:00.000Z", snippet: "Sidebar", ranges: [[0, 7]] },
          { type: "assistant", messageID: "msg_2", time: "2026-12-01T11:00:00.000Z", snippet: "the sidebar", ranges: [[4, 11]] },
        ],
      }),
      () => "app",
    )

    expect(row.titleRanges).toEqual([[0, 7]])
    expect(row.messageID).toBe("msg_2")
  })

  test("a title snippet that is not the title (a stale index) marks nothing", () => {
    const row = rowOf("s", result("a", { title: "New title", matches: [{ type: "title", time: "2026-12-01T10:00:00.000Z", snippet: "Old title", ranges: [[0, 3]] }] }), () => "app")

    expect(row.titleRanges).toEqual([])
  })

  test("an unreadable time falls back to when the session was updated", () => {
    const row = rowOf("s", result("a", { matches: [{ type: "user", messageID: "m", time: "nope", snippet: "x", ranges: [] }] }), () => "app")

    expect(row.time).toBe(Date.parse("2026-12-01T10:00:00.000Z"))
  })
})

describe("mergeSearch", () => {
  test("no server answered is a failure", () => {
    expect(mergeSearch("q", [{ server: "s", output: undefined }], project)).toEqual({ query: "q", status: "failed", results: [], truncated: false })
  })

  test("every index off is off, with no rows", () => {
    const merged = mergeSearch("q", [{ server: "s", output: output([], { status: "off" }) }], project)

    expect(merged.status).toBe("off")
  })

  test("a server without an index does not hide another's results", () => {
    const merged = mergeSearch(
      "q",
      [
        { server: "a", output: output([], { status: "off" }) },
        { server: "b", output: output([result("x")]) },
      ],
      project,
    )

    expect(merged.status).toBe("ready")
    expect(merged.results.map((row) => row.key)).toEqual(["b\0x"])
  })

  test("building wins, with the least advanced progress", () => {
    const merged = mergeSearch(
      "q",
      [
        { server: "a", output: output([result("x")], { status: "building", progress: 0.6 }) },
        { server: "b", output: output([], { status: "building", progress: 0.2 }) },
        { server: "c", output: output([]) },
      ],
      project,
    )

    expect(merged.status).toBe("building")
    expect(merged.progress).toBe(0.2)
    expect(merged.results).toHaveLength(1)
  })

  test("rows are newest first across servers and name their project", () => {
    const merged = mergeSearch(
      "q",
      [
        { server: "a", output: output([result("old", { updated: "2026-11-01T00:00:00.000Z", directory: "/w/one" })]) },
        { server: "b", output: output([result("new", { updated: "2026-12-05T00:00:00.000Z", directory: "/w/two" })]) },
      ],
      project,
    )

    expect(merged.results.map((row) => [row.key, row.project])).toEqual([
      ["b\0new", "two"],
      ["a\0old", "one"],
    ])
  })

  test("a list longer than the cap is cut and says so", () => {
    const many = Array.from({ length: MAX_ROWS + 5 }, (_, index) => result(`r${index}`))
    const merged = mergeSearch("q", [{ server: "s", output: output(many) }], project)

    expect(merged.results).toHaveLength(MAX_ROWS)
    expect(merged.truncated).toBe(true)
  })

  test("the server's own cap shows through", () => {
    const merged = mergeSearch("q", [{ server: "s", output: output([result("a")], { truncated: true }) }], project)

    expect(merged.truncated).toBe(true)
  })
})
