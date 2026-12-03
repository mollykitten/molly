import type { ViewDiff } from "@opencode/session-ui/session-diff"

/** What a diff must offer to be split into change blocks: the viewer's own parse of it. */
export type BlockSource = Pick<ViewDiff["fileDiff"], "hunks" | "isPartial" | "additionLines" | "deletionLines">

/**
 * A run of changed lines: the unit "Revert this change" acts on. Consecutive added and deleted lines are one block, and
 * unchanged lines between two runs separate them, whatever hunk the patch put them in.
 */
export type ChangeBlock = {
  /** Position among the file's blocks, from 0. */
  index: number
  /** Where the block starts in the new and in the old file, as zero-based line indexes. */
  additionLineIndex: number
  deletionLineIndex: number
  additions: number
  deletions: number
}

/**
 * The change blocks of a diff, or none when the diff is partial: a partial diff carries only the lines around its
 * changes, so a block cannot be put back into the file from it.
 */
export function changeBlocks(diff: BlockSource): readonly ChangeBlock[] {
  if (diff.isPartial) return []

  const blocks: ChangeBlock[] = []

  for (const hunk of diff.hunks) {
    for (const content of hunk.hunkContent) {
      if (content.type !== "change") continue
      blocks.push({
        index: blocks.length,
        additionLineIndex: content.additionLineIndex,
        deletionLineIndex: content.deletionLineIndex,
        additions: content.additions,
        deletions: content.deletions,
      })
    }
  }

  return blocks
}

/**
 * The line a block's controls hang under: its last line on the new side, or on the old side when the block only
 * deletes. `lineNumber` counts from 1, as the viewer's annotations do.
 */
export function blockAnchor(block: ChangeBlock): { side: "additions" | "deletions"; lineNumber: number } {
  if (block.additions > 0) return { side: "additions", lineNumber: block.additionLineIndex + block.additions }

  return { side: "deletions", lineNumber: block.deletionLineIndex + block.deletions }
}

/** The new file with one block taken back: its added lines out, its deleted lines in. */
export function revertBlock(diff: BlockSource, block: ChangeBlock): string {
  const { additionLines, deletionLines } = diff

  return [
    ...additionLines.slice(0, block.additionLineIndex),
    ...deletionLines.slice(block.deletionLineIndex, block.deletionLineIndex + block.deletions),
    ...additionLines.slice(block.additionLineIndex + block.additions),
  ].join("")
}

/** The file as the diff's old side has it, for a whole-file revert of a file that existed before. */
export function oldContents(diff: Pick<BlockSource, "deletionLines" | "isPartial">): string | undefined {
  return diff.isPartial ? undefined : diff.deletionLines.join("")
}

/** The file as the diff's new side has it: what the file holds while it still matches the diff. */
export function newContents(diff: Pick<BlockSource, "additionLines" | "isPartial">): string | undefined {
  return diff.isPartial ? undefined : diff.additionLines.join("")
}
