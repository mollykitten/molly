import type { QuietBlock, QuietTurn } from "./model"

/**
 * What a turn or block is known by on the page, so an older page landing above it keeps its nodes. A turn an older page
 * extends at its start takes the id of its new first message, so it is known again by the blocks it already had.
 */
export function createTurnKeys() {
  let known = new Map<string, string>()

  return (turns: readonly QuietTurn[]) => {
    const next = new Map<string, string>()
    const taken = new Set<string>()
    let asked: string | undefined

    const keys = turns.map((turn) => {
      const marks = [turn.id]

      if (turn.type === "user") asked = turn.id
      else {
        // The reply the agent is thinking about has no message yet: it is the first after what the person asked.
        if (asked) marks.push(`reply:${asked}`)
        asked = undefined
        marks.push(...turn.blocks.flatMap((block) => blockMark(block) ?? []))
      }

      const found = marks.map((mark) => known.get(mark)).find((key) => key !== undefined && !taken.has(key))
      let key = found ?? turn.id

      while (taken.has(key)) key += "+"
      taken.add(key)
      marks.forEach((mark) => next.set(mark, key))

      return key
    })

    known = next

    return keys
  }
}

function blockMark(block: QuietBlock) {
  return "id" in block ? `${block.type}:${block.id}` : undefined
}

/**
 * Keys of the blocks inside one reply. A block with no id is counted from the reply's end, where such blocks wait (an
 * approval, the plan, the next-step box) while text and tool steps come in before them.
 */
export function blockKeys(blocks: readonly QuietBlock[]) {
  return blocks.map((block, index) => blockMark(block) ?? `${block.type}#${blocks.length - index}`)
}
