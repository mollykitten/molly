import { Predicate } from "effect"
import type { QuietBlock, QuietTurn } from "./model"

/**
 * What the copy button of a message puts on the clipboard: the message as markdown. A person's message is their text as typed; a
 * reply is its text parts in order, as the model wrote them, one paragraph apart. The steps, the thinking, the cards and the
 * notes around them are the work, not the reply, and stay out.
 */
export function turnText(turn: QuietTurn): string {
  if (turn.type === "user") return turn.text

  return turn.blocks
    .map(blockText)
    .filter((text) => text.trim() !== "")
    .join("\n\n")
    .trim()
}

function blockText(block: QuietBlock): string {
  if (block.type === "markdown") return block.text.trim()

  if (block.type === "text") return block.segments.map((segment) => (Predicate.isString(segment) ? segment : `\`${segment.code}\``)).join("")

  return ""
}

/** A reply is still being written: a text part grows, or a step or the thinking runs. Its copy button waits for the end. */
export function turnLive(turn: QuietTurn): boolean {
  if (turn.type === "user") return false

  return turn.blocks.some((block) => (block.type === "markdown" && block.streaming) || (block.type === "actions" && block.live !== undefined))
}
