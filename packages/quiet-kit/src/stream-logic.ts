// The pace of a reply's text as it streams in, apart from the DOM so it can be tested on its own (`stream-logic.test.ts`).
// A provider sends its text in bursts; the reader sees it come in at a steady pace, a word at a time, and about half a second
// behind what has arrived, never a whole second. The cut never falls inside a word, a character, a code fence's opening line
// or a table row, so the markdown under it does not flicker between two readings.

/** How the text came in so far: what was shown of it, and how far the reveal has got (`position`, fractional). */
export type Reveal = {
  /** The text the state was last stepped with. */
  text: string
  /** How much of it is shown: always a cut `revealEnd` allows, never less than before while the text only grows. */
  shown: number
  /** Where the reveal has got, in characters: it runs ahead of `shown` until the next whole word. */
  position: number
  /** Characters a second now. */
  rate: number
  /** The pace the backlog asked for when text last came in: the rate eases toward it and holds it until caught up. */
  target: number
  /** Milliseconds since the text last changed: a tail that has been still this long is not waiting for the rest of its word. */
  still: number
}

export const REVEAL = {
  /** The slowest pace, characters a second: a few words do not crawl in. */
  minRate: 90,
  /** Text that comes in is worked off over about this long, so the tail lags by about this much. */
  catchUp: 500,
  /** And never by more than this, whatever the easing says. */
  maxLag: 1000,
  /** How quickly the pace follows a new burst, in milliseconds. */
  smoothing: 120,
  /** A word longer than this (a URL, a hash, text with no spaces) is revealed by characters. */
  longWord: 32,
  /** The last word has been still this long: it is shown although no space has followed it yet. */
  settle: 200,
  /** The view steps the reveal about this often, in milliseconds: each step renders the markdown again. */
  cadence: 32,
} as const

/** Everything shown at once: a finished reply, history, the text a reply already had when the page opened. */
export function startReveal(text: string): Reveal {
  return { text, shown: text.length, position: text.length, rate: 0, target: 0, still: 0 }
}

/** The length of the part two texts share from their start. */
function sharedStart(a: string, b: string) {
  const end = Math.min(a.length, b.length)
  let index = 0

  while (index < end && a.charCodeAt(index) === b.charCodeAt(index)) index++

  return index
}

/**
 * One frame of the reveal: `dt` milliseconds after the last. The text only grows while a reply streams; when it changed
 * otherwise (a rewrite), the shown part falls back to what the two texts still share. Pass `live: false` for the turn's end.
 */
export function stepReveal(state: Reveal, text: string, dt: number, live = true): Reveal {
  if (!live) return startReveal(text)

  let { shown, position, rate, target } = state
  const changed = text !== state.text
  const still = changed ? 0 : state.still + dt

  if (changed && !text.startsWith(state.text.slice(0, shown))) {
    shown = revealEnd(text, sharedStart(state.text, text), true)
    position = shown
  }

  const backlog = Math.max(0, text.length - position)

  if (backlog === 0) return { text, shown: Math.max(shown, revealEnd(text, text.length, still < REVEAL.settle)), position, rate: 0, target: 0, still }

  // The pace is set when text comes in and held until it is worked off: a pace taken from the shrinking backlog every frame
  // would slow down toward the end and never quite get there. A delta that comes in meanwhile may raise it, never lower it,
  // or a burst followed by a trickle of small deltas would be worked off ever more slowly.
  if (changed || target === 0) target = Math.max(target, REVEAL.minRate, (backlog * 1000) / REVEAL.catchUp)

  // From rest the reveal starts at its pace; while moving it eases into a new one, so a burst does not jolt it.
  rate = rate === 0 ? target : rate + (target - rate) * Math.min(1, dt / REVEAL.smoothing)
  // A floor while the easing catches up with a new target: never slower than working off the backlog within `maxLag`.
  rate = Math.max(rate, (backlog * 1000) / REVEAL.maxLag, REVEAL.minRate)

  const moved = Math.min(text.length, position + (rate * dt) / 1000)
  const end = revealEnd(text, Math.floor(moved), still < REVEAL.settle)

  return { text, shown: Math.max(shown, end), position: moved, rate, target, still }
}

/** Whether a frame would change nothing: the reveal has used up what came in, and a held tail has had time to settle. */
export function revealIdle(state: Reveal) {
  return state.position >= state.text.length && (state.shown >= state.text.length || state.still >= REVEAL.settle)
}

const SPACE = /\s/

const graphemes = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : undefined

/** The last place at or before `index` that does not split a character (a surrogate pair, an emoji with its modifiers, an accent). */
function graphemeEnd(text: string, index: number) {
  if (index <= 0 || index >= text.length) return Math.max(0, Math.min(index, text.length))

  if (graphemes) {
    // Segment a window around the cut that starts at a space (always a boundary) or far enough back for any real cluster:
    // a window that starts inside a cluster would take its own start for a boundary.
    const space = text.lastIndexOf(" ", index - 1)
    const from = space >= 0 && index - space <= 256 ? space : Math.max(0, index - 256)
    let end = from

    for (const part of graphemes.segment(text.slice(from, Math.min(text.length, index + 16)))) {
      const next = from + part.index

      if (next > index) break
      end = next
    }

    return end
  }

  // Without Intl.Segmenter: at least never between the halves of a surrogate pair.
  const code = text.charCodeAt(index)

  return code >= 0xdc00 && code <= 0xdfff ? index - 1 : index
}

const FENCE = /^ {0,3}(```|~~~)/

const ROW = /^ {0,3}\|/

const DIVIDER = /^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

/** A line that may be (the start of) a table's divider: dashes, with nothing but bars, colons and spaces besides. */
const DIVIDING = /^[|:\s]*-[-|:\s]*$/

const lineAt = (text: string, index: number) => {
  const start = text.lastIndexOf("\n", index - 1) + 1
  const newline = text.indexOf("\n", start)

  return { start, end: newline < 0 ? text.length : newline + 1, complete: newline >= 0, text: text.slice(start, newline < 0 ? text.length : newline) }
}

/**
 * Where the shown text may end, at or before `index` (or a little after, to take a line that must come whole). `live`: more is
 * coming, so a word at the end may not be whole yet, and a line that must come whole waits for its end.
 *
 * - After a whole word: at the space that ends it. A word longer than `REVEAL.longWord`, or text with no spaces, by characters.
 * - A code fence's opening (or closing) line comes whole, so the block does not read as a paragraph for a moment.
 * - A table row comes whole, and the head row only with the divider under it: before that it would read as a paragraph.
 */
export function revealEnd(text: string, index: number, live: boolean): number {
  const at = Math.max(0, Math.min(index, text.length))
  const end = at === text.length && !live ? at : wordEnd(text, at)

  return markdownEnd(text, end)
}

function wordEnd(text: string, index: number) {
  if (index <= 0) return 0

  // At a space, or right after a whole word: cut there.
  if (index < text.length && SPACE.test(text[index])) return index

  let start = -1

  for (let at = index - 1; at >= Math.max(0, index - REVEAL.longWord - 1); at--) {
    if (SPACE.test(text[at])) {
      start = at + 1
      break
    }
  }

  if (start < 0 && index > REVEAL.longWord) return graphemeEnd(text, index)

  start = Math.max(start, 0)

  let after = index

  while (after < text.length && after - start <= REVEAL.longWord && !SPACE.test(text[after])) after++

  // A long word (or a script with no spaces) goes by characters; a short one comes whole or not at all.
  return after - start > REVEAL.longWord ? graphemeEnd(text, index) : start
}

function markdownEnd(text: string, end: number): number {
  if (end <= 0) return 0

  // The line the last shown character is on: right after a newline, that is the line it ends.
  const line = lineAt(text, end - 1)
  // Held at a line's start: the line before it may have to wait too (a table's head above its unfinished divider).
  const held = () => markdownEnd(text, line.start)

  if (FENCE.test(line.text)) return line.complete ? line.end : held()

  // A table's rows and divider: lines right under a line with a bar (a table needs no bar at a line's start, and its divider
  // may have none at all).
  const previous = line.start > 0 ? lineAt(text, line.start - 1) : undefined
  const row = previous !== undefined && previous.text.includes("|")

  if (!line.text.includes("|") && !(row && DIVIDING.test(line.text))) return end

  if (!line.complete) return ROW.test(line.text) || row ? held() : end

  if (row) return line.end

  // A head row waits for the divider under it; with something else under it, it was no table, and it shows whole.
  const below = line.end < text.length ? lineAt(text, line.end) : undefined

  if (!below) return held()

  // Anything but bars, colons, dashes and spaces under it: it is no divider, whatever comes next.
  if (/[^|:\-\s]/.test(below.text)) return line.end

  if (!below.complete) return held()

  return DIVIDER.test(below.text) ? below.end : line.end
}
