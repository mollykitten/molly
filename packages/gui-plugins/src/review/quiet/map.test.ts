import { describe, expect, test } from "bun:test"
import { isLargeChange, LARGE_DIFF_LINES, quietChangeFiles, quietChangeTotals, quietScopes, splitPath, statusLetter } from "./map"

const diff = (file: string, additions = 1, deletions = 0, status: "added" | "deleted" | "modified" = "modified") => ({
  file,
  additions,
  deletions,
  status,
})

describe("splitPath", () => {
  test("separates the name from its folders", () => {
    expect(splitPath("src/app/main.ts")).toEqual({ name: "main.ts", dir: "src/app" })
    expect(splitPath("README.md")).toEqual({ name: "README.md", dir: "" })
  })

  test("keeps the trailing slash of a folder entry", () => {
    expect(splitPath("src/new/")).toEqual({ name: "new/", dir: "src" })
    expect(splitPath("docs/")).toEqual({ name: "docs/", dir: "" })
  })
})

describe("quietChangeFiles", () => {
  test("lists files folder by folder, top level first", () => {
    const files = quietChangeFiles([diff("src/b.ts"), diff("z.md"), diff("src/a.ts"), diff("a.md"), diff("lib/x.ts")])

    expect(files.map((file) => file.path)).toEqual(["a.md", "z.md", "lib/x.ts", "src/a.ts", "src/b.ts"])
  })

  test("carries status and counts through", () => {
    expect(quietChangeFiles([diff("a.ts", 4, 2, "added")])).toEqual([
      { path: "a.ts", name: "a.ts", dir: "", status: "added", additions: 4, deletions: 2 },
    ])
  })

  test("does not reorder the diffs it was given", () => {
    const input = [diff("b.ts"), diff("a.ts")]

    quietChangeFiles(input)

    expect(input.map((item) => item.file)).toEqual(["b.ts", "a.ts"])
  })
})

describe("quietChangeTotals", () => {
  test("adds the lines of every file", () => {
    expect(quietChangeTotals(quietChangeFiles([diff("a.ts", 3, 1), diff("b.ts", 10, 0)]))).toEqual({
      files: 2,
      additions: 13,
      deletions: 1,
    })
    expect(quietChangeTotals([])).toEqual({ files: 0, additions: 0, deletions: 0 })
  })
})

describe("quietScopes", () => {
  const label = (key: string) => key

  test("shows the session first and only what the review offers", () => {
    expect(quietScopes(["branch", "git", "turn", "session"], label).map((scope) => scope.key)).toEqual([
      "session",
      "turn",
      "git",
      "branch",
    ])
    expect(quietScopes(["git"], label).map((scope) => scope.key)).toEqual(["git"])
    expect(quietScopes([], label)).toEqual([])
  })
})

describe("isLargeChange", () => {
  test("folds a diff past the line limit", () => {
    expect(isLargeChange({ additions: LARGE_DIFF_LINES, deletions: 1 })).toBe(true)
    expect(isLargeChange({ additions: 10, deletions: 10 })).toBe(false)
  })
})

describe("statusLetter", () => {
  test("is the letter git prints", () => {
    expect([statusLetter("added"), statusLetter("deleted"), statusLetter("modified")]).toEqual(["A", "D", "M"])
  })
})
