// The pure part of the conversation's find: matching a query in the text of a block, and mapping a match back to the text nodes
// it spans. No DOM here (a node is whatever the caller holds for one), so the rules are testable and the walker stays thin.

/** One run of text inside a block: the text of a node, and the node itself, which the caller needs to draw the match. */
export type Piece<N> = { text: string; node: N }

/** One end of a match: a node and an offset into its text. */
export type Spot<N> = { node: N; offset: number }

/** A match: from `start` to `end` (exclusive), in the nodes of one block. A match across a bold word or a code span spans nodes. */
export type Mark<N> = { start: Spot<N>; end: Spot<N> }

/**
 * A string folded to lower case, with the way back to the string it came from. `toLowerCase()` can change a string's length
 * ("İ" is two units when folded), so an offset in the folded text is not one in the original; when no character changes length,
 * `back` is absent and the offsets are the same.
 */
export type Folded = {
  text: string
  /** For each unit of `text`, where the character it came from starts and ends in the original. */
  back?: { from: Int32Array; to: Int32Array }
}

/**
 * Letters that are one for a reader: a word-final "ς" and a plain "σ" (lower-casing a whole word ends it with "ς", and a person
 * types "σ"), and a no-break space and a space. Each is one unit for one unit, so the offsets do not move.
 */
const SAME = /[ς\u00a0\u202f]/g

const same = (char: string) => (char === "ς" ? "σ" : " ")

export function fold(original: string): Folded {
  const text = original.toLowerCase()

  if (text.length === original.length) return { text: text.replace(SAME, same) }

  // Some character changed length: fold one code point at a time, and note where each folded unit came from.
  const from: number[] = []
  const to: number[] = []
  let folded = ""
  let at = 0

  for (const char of original) {
    const lower = char.toLowerCase().replace(SAME, same)

    for (let unit = 0; unit < lower.length; unit++) {
      from.push(at)
      to.push(at + char.length)
    }

    folded += lower
    at += char.length
  }

  return { text: folded, back: { from: Int32Array.from(from), to: Int32Array.from(to) } }
}

/**
 * The matches of `needle` (already folded) in `text`, as ranges of the original text, never overlapping, in order. Without
 * a needle there is none. At most `limit` are returned.
 */
export function search(text: string, needle: string, limit = Infinity): [start: number, end: number][] {
  if (!needle || !text) return []

  const haystack = fold(text)
  const found: [number, number][] = []
  let at = haystack.text.indexOf(needle)

  while (at !== -1 && found.length < limit) {
    const end = at + needle.length

    found.push(
      haystack.back ? [haystack.back.from[at] ?? at, haystack.back.to[end - 1] ?? end] : [at, end],
    )
    at = haystack.text.indexOf(needle, end)
  }

  return found
}

/** The node and offset that the position `at` of a block's text falls into; at a seam a start goes to the node after it and an `end` to the node before. */
function spotAt<N>(pieces: readonly Piece<N>[], starts: readonly number[], at: number, end: boolean): Spot<N> | undefined {
  // The last piece that starts at or before `at`; for an end, the first piece that ends at or after it. No piece is empty.
  let low = 0
  let high = pieces.length - 1

  while (low < high) {
    const middle = (low + high + (end ? 0 : 1)) >> 1
    const piece = pieces[middle]!
    const before = end ? starts[middle]! + piece.text.length >= at : starts[middle]! <= at

    if (end) {
      if (before) high = middle
      else low = middle + 1
    } else if (before) low = middle
    else high = middle - 1
  }

  const piece = pieces[low]

  if (!piece) return undefined

  return { node: piece.node, offset: Math.min(Math.max(at - starts[low]!, 0), piece.text.length) }
}

/**
 * The matches of `needle` (folded) in a block: the text of its pieces joined, searched as one, and every match put back on
 * the nodes it spans. A phrase that runs through `code` or bold text is found; the pieces of other blocks are never joined to
 * it. A match that starts in an empty piece or on a seam starts in the node that holds its first character.
 */
export function marksIn<N>(all: readonly Piece<N>[], needle: string, limit = Infinity): Mark<N>[] {
  // An empty node holds no character, so no match starts or ends in it.
  const pieces = all.filter((piece) => piece.text.length > 0)

  if (!needle || pieces.length === 0) return []

  const starts: number[] = []
  let total = 0

  for (const piece of pieces) {
    starts.push(total)
    total += piece.text.length
  }

  const joined = pieces.length === 1 ? pieces[0]!.text : pieces.map((piece) => piece.text).join("")

  return search(joined, needle, limit).flatMap(([from, to]) => {
    // The first character sits in the piece where `from` is not at its end: skip empty pieces and seams.
    const first = spotAt(pieces, starts, from, false)
    const last = spotAt(pieces, starts, to, true)

    return first && last ? [{ start: first, end: last }] : []
  })
}

/** Where a match is on screen, relative to the same origin as its view: its top and bottom edge. */
export type Band = { top: number; bottom: number }

/**
 * The match nearest to what is on screen, for matches that are in order from the top of the conversation (`band(i)` is the
 * i-th match's edges; they only grow). A match in the view wins, the first one if several are; with none in view, the nearest
 * above it, and with none above, the first below. Binary search: it asks for the edges of a handful of matches, not of every one.
 */
export function nearest(count: number, band: (index: number) => Band, view: Band): number {
  if (count <= 0) return -1

  // The first match that does not end above the view.
  let low = 0
  let high = count

  while (low < high) {
    const middle = (low + high) >> 1

    if (band(middle).bottom > view.top) high = middle
    else low = middle + 1
  }

  if (low < count && band(low).top < view.bottom) return low

  // None in view: the last above it, else the first below.
  return low > 0 ? low - 1 : 0
}

/** The index a step of `direction` (1 down, -1 up) from `index` reaches, going round the ends. Without a current one, the first or the last. */
export function step(index: number, count: number, direction: 1 | -1): number {
  if (count <= 0) return -1

  if (index < 0 || index >= count) return direction === 1 ? 0 : count - 1

  return (index + direction + count) % count
}

/** A match's key: the turn it is in and its place among that turn's matches. It holds while the conversation grows around it. */
export function keyOf(turn: string, nth: number, duplicate = 0): string {
  return `${turn}#${nth}${duplicate ? `~${duplicate}` : ""}`
}

/**
 * What surrounds a match, for finding the same match again when its turn has been drawn anew and its key is gone: the text
 * right before and right after it, up to `size` characters each, in the text nodes the match starts and ends in.
 */
export function contextOf(startText: string, startOffset: number, endText: string, endOffset: number, size = 24): string {
  return `${startText.slice(Math.max(0, startOffset - size), startOffset)}\u0000${endText.slice(endOffset, endOffset + size)}`
}

/**
 * Of the matches that surround themselves with the same text as the one the person was on (`contexts`, by index), the one whose
 * distance from the end of the list is nearest to what it was (`fromEnd`): earlier messages come in above and leave the distance
 * to the end as it was. Nothing when none has that context.
 */
export function sameContext(contexts: readonly (string | undefined)[], wanted: string, fromEnd: number): number {
  let best = -1
  let gap = Infinity

  contexts.forEach((context, at) => {
    if (context !== wanted) return

    const distance = Math.abs(contexts.length - 1 - at - fromEnd)

    if (distance < gap) {
      best = at
      gap = distance
    }
  })

  return best
}
