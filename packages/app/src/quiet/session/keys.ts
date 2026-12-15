import type { QuietBlock, QuietTurn } from "./model"

/**
 * Gives each item of a list the key it had the last time, when it still has any of the marks it had then. So an older page
 * landing above keeps the page's nodes: what it extends at its start takes a new id, but keeps what it already held.
 */
function createKeeper() {
  let known = new Map<string, string>()

  return (items: readonly { own: string; marks: readonly string[] }[]) => {
    const next = new Map<string, string>()
    const taken = new Set<string>()

    const keys = items.map((item) => {
      const found = item.marks.map((mark) => known.get(mark)).find((key) => key !== undefined && !taken.has(key))
      let key = found ?? item.own

      while (taken.has(key)) key += "+"
      taken.add(key)

      // The first to have a mark keeps it: two items with the same one would otherwise swap keys on every look.
      for (const mark of item.marks) if (!next.has(mark)) next.set(mark, key)

      return key
    })

    known = next

    return keys
  }
}

// What a block is known by. A group of steps takes the id of its first tool, so it is known by every step it holds.
function blockMarks(block: QuietBlock) {
  if (!("id" in block)) return []

  if (block.type !== "actions") return [`${block.type}:${block.id}`]

  return [`actions:${block.id}`, ...block.steps.map((step) => `step:${step.id}`)]
}

/** The keys of the conversation's turns. */
export function createTurnKeys() {
  const keep = createKeeper()

  return (turns: readonly QuietTurn[]) => {
    let asked: string | undefined

    return keep(
      turns.map((turn) => {
        const marks = [turn.id]

        if (turn.type === "user") asked = turn.id
        else {
          // The reply the agent is thinking about has no message yet: it is the first after what the person asked.
          if (asked) marks.push(`reply:${asked}`)
          asked = undefined
          marks.push(...turn.blocks.flatMap(blockMarks))
        }

        return { own: turn.id, marks }
      }),
    )
  }
}

/**
 * The keys of the blocks inside one reply. A block with no id (an approval, the plan, the next-step box) is known by its
 * kind and its turn among that kind, so it stays itself while text comes in before it or another card after it goes.
 */
export function createBlockKeys() {
  const keep = createKeeper()

  return (blocks: readonly QuietBlock[]) => {
    const seen = new Map<string, number>()

    return keep(
      blocks.map((block) => {
        const marks = blockMarks(block)

        if (marks.length) return { own: marks[0], marks }
        const at = seen.get(block.type) ?? 0
        seen.set(block.type, at + 1)
        const own = `${block.type}#${at}`

        return { own, marks: [own] }
      }),
    )
  }
}
