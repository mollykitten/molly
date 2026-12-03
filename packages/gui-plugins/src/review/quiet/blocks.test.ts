import { describe, expect, test } from "bun:test"
import { resolveFileDiff } from "@opencode/session-ui/session-diff"
import { blockAnchor, changeBlocks, newContents, oldContents, revertBlock } from "./blocks"

const diffOf = (before: string, after: string) => resolveFileDiff({ file: "a.txt", before, after })

const before = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", ""].join("\n")

// Two separate edits and a deletion at the end of the file.
const after = ["one", "TWO", "three", "four", "five", "six", "seven", "eight", "nine!", "added", "ten", ""].join("\n")

describe("changeBlocks", () => {
  test("splits a diff into runs of changed lines, in file order", () => {
    const blocks = changeBlocks(diffOf(before, after))

    expect(blocks.map((block) => [block.index, block.additions, block.deletions])).toEqual([
      [0, 1, 1],
      [1, 2, 1],
    ])
  })

  test("a diff with no changes has no blocks", () => {
    expect(changeBlocks(diffOf(before, before))).toEqual([])
  })

  test("a partial diff has none, since its lines are only a window onto the file", () => {
    const partial = { ...diffOf(before, after), isPartial: true }

    expect(changeBlocks(partial)).toEqual([])
    expect(oldContents(partial)).toBeUndefined()
    expect(newContents(partial)).toBeUndefined()
  })
})

describe("revertBlock", () => {
  test("takes back one block and leaves the others", () => {
    const diff = diffOf(before, after)
    const [first, second] = changeBlocks(diff)

    expect(revertBlock(diff, first!)).toBe(
      ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine!", "added", "ten", ""].join("\n"),
    )
    expect(revertBlock(diff, second!)).toBe(
      ["one", "TWO", "three", "four", "five", "six", "seven", "eight", "nine", "ten", ""].join("\n"),
    )
  })

  test("handles a pure insertion and a pure deletion", () => {
    const inserted = diffOf("a\nb\n", "a\nx\nb\n")
    const [insertion] = changeBlocks(inserted)

    expect(revertBlock(inserted, insertion!)).toBe("a\nb\n")

    const removed = diffOf("a\nx\nb\n", "a\nb\n")
    const [deletion] = changeBlocks(removed)

    expect(revertBlock(removed, deletion!)).toBe("a\nx\nb\n")
  })

  test("keeps a missing final newline as the side it belongs to has it", () => {
    const diff = diffOf("a\nb", "a\nb\nc\n")
    const blocks = changeBlocks(diff)

    expect(blocks.length).toBe(1)
    expect(revertBlock(diff, blocks[0]!)).toBe("a\nb")
  })

  test("reverting every block in turn gives back the old file", () => {
    const diff = diffOf(before, after)
    // Reverting the later block first keeps the earlier block's indexes valid.

    const text = changeBlocks(diff)
      .toReversed()
      .reduce((contents, block) => {
        const next = resolveFileDiff({ file: "a.txt", before: oldContents(diff)!, after: contents })
        const target = changeBlocks(next).find((candidate) => candidate.additionLineIndex === block.additionLineIndex)

        return revertBlock(next, target!)
      }, after)

    expect(text).toBe(before)
  })
})

describe("blockAnchor", () => {
  test("hangs under the last added line, counted from one", () => {
    const [first, second] = changeBlocks(diffOf(before, after))

    expect(blockAnchor(first!)).toEqual({ side: "additions", lineNumber: 2 })
    expect(blockAnchor(second!)).toEqual({ side: "additions", lineNumber: 10 })
  })

  test("hangs a deletion under its last deleted line on the old side", () => {
    const [block] = changeBlocks(diffOf("a\nx\ny\nb\n", "a\nb\n"))

    expect(blockAnchor(block!)).toEqual({ side: "deletions", lineNumber: 3 })
  })
})

describe("contents", () => {
  test("reads either side of a complete diff", () => {
    const diff = diffOf(before, after)

    expect(oldContents(diff)).toBe(before)
    expect(newContents(diff)).toBe(after)
  })
})
