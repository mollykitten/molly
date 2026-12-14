import { batch, createEffect, createSignal, on, onCleanup, untrack } from "solid-js"
import { contextOf, fold, keyOf, marksIn, nearest, sameContext, step, type Piece } from "./find-text"

// Find in the conversation: the text of the messages on screen (the person's, the replies and the blocks that are open), every
// match marked with the CSS Custom Highlight API, a count and steps between them. The rules of matching are `find-text.ts`;
// this file walks the DOM, keeps the marks and the current match, and follows the conversation as it changes.

/** The side panel (a file, the browser, a terminal) and the bottom pane (terminals): each has its own find, and the key is theirs. */
const PANELS = "[data-slot='session-side-region'], [data-slot='session-bottom-pane']"

/**
 * Whether a find key that went to `target` is the session's: everywhere but inside the side panel and the bottom pane, whose
 * file, browser and terminal have their own find. The conversation, its composer, the sidebar, the top bar and the page itself
 * (nothing focused) are the session's. Under an open modal dialog the key does nothing: the bar would open behind it.
 */
export function inFindScope(target: EventTarget | null) {
  if (document.querySelector("[aria-modal='true']")) return false

  if (!(target instanceof Element)) return true

  return !target.closest(PANELS)
}

/** The keys that scroll a conversation: pressing one is the person taking over the scroll. */
const SCROLL_KEYS = new Set(["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " "])

/** A key that scrolls the conversation, not one typed or moving the caret in a field. */
export function isScrollKey(event: KeyboardEvent) {
  if (!SCROLL_KEYS.has(event.key)) return false

  return !(event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]"))
}

/** The attribute a message's root carries (the kit's `turnId`): the id of the turn, which a match is kept by. */
const TURN = "data-turn-id"

const MATCH = "quiet-find"

const CURRENT = "quiet-find-current"

/** Past this many matches the count says "10,000+" and the rest are not marked: a one-letter query would otherwise mark every word. */
export const MAX_MATCHES = 10_000

/** What is not the person's reading: a message's buttons and counters, text for a screen reader, icons, fields. */
const SKIP = ".qk-message-actions, .qk-visually-hidden, svg, [aria-hidden='true'], textarea, input, select, script, style"

// The tags that are blocks whatever the style says, and the ones that are inline unless it does; the rest (a `span`) are asked.
const BLOCK = new Set(
  "ADDRESS ARTICLE ASIDE BLOCKQUOTE BUTTON DD DETAILS DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION SUMMARY TABLE TBODY TD TFOOT TH THEAD TR UL".split(
    " ",
  ),
)

const INLINE = new Set("A ABBR B BDI BDO CITE CODE DEL EM I INS KBD MARK Q S SAMP SMALL STRONG SUB SUP TIME U VAR WBR".split(" "))

// Per element: is it a block. Styles can change between two uses of the bar, so it is made anew when the bar opens.
let shown = new WeakMap<Element, boolean>()

function isBlock(element: Element) {
  if (BLOCK.has(element.tagName)) return true

  if (INLINE.has(element.tagName)) return false

  let block = shown.get(element)

  if (block === undefined) {
    const display = getComputedStyle(element).display

    // An inline-block (a word that blurs in while it streams) is still part of its line; a flex or grid item is a block of its own.
    block = !(display.startsWith("inline") || display === "contents")
    shown.set(element, block)
  }

  return block
}

/** The text a message holds that a person can read now, as pieces of blocks: text that is joined in a block, never across blocks. */
function blocksOf(root: Element): Piece<Text>[][] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  // Per element, once: the block it is in, or nothing when it is not read (a button's counter, a hidden element).
  const place = new Map<Element, Element | null>()
  const blocks: Piece<Text>[][] = []
  let block: Element | undefined
  let pieces: Piece<Text>[] = []

  const flush = () => {
    if (pieces.length) blocks.push(pieces)
    pieces = []
  }

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement

    if (!parent) continue

    let into = place.get(parent)

    if (into === undefined) {
      into = null

      if (!parent.closest(SKIP) && parent.checkVisibility?.({ checkVisibilityCSS: true, contentVisibilityAuto: true }) !== false) {
        let up: Element | null = parent

        while (up && up !== root && !isBlock(up)) up = up.parentElement
        into = up ?? root
      }

      place.set(parent, into)
    }

    if (!into) continue

    // A line break ends the line: the words on both sides of it are not one.
    const previous = node.previousSibling

    if (into !== block || (previous instanceof Element && previous.tagName === "BR")) {
      flush()
      block = into
    }

    // SAFETY: the walker was made with `SHOW_TEXT`, so every node it yields is a Text.
    pieces.push({ text: (node as Text).data, node: node as Text })
  }

  flush()

  return blocks
}

type Scan = { ranges: StaticRange[]; cut: boolean }

/**
 * The marks of `needle` (folded) in a message, as the ranges of its text nodes, top to bottom: at most `limit`, and whether there
 * are more (`cut`). One more than `limit` is read to know it, and not kept.
 */
function scan(root: Element, needle: string, limit: number): Scan {
  const ranges: StaticRange[] = []

  for (const pieces of blocksOf(root)) {
    for (const mark of marksIn(pieces, needle, limit + 1 - ranges.length)) {
      ranges.push(
        new StaticRange({
          startContainer: mark.start.node,
          startOffset: mark.start.offset,
          endContainer: mark.end.node,
          endOffset: mark.end.offset,
        }),
      )
    }

    if (ranges.length > limit) break
  }

  const cut = ranges.length > limit

  return { ranges: cut ? ranges.slice(0, limit) : ranges, cut }
}

const textOf = (node: Node) => node.textContent ?? ""

/** A match drawn on screen as a live range, for its place; nothing when the text it marked has changed under it. */
function live(range: StaticRange): Range | undefined {
  try {
    const result = document.createRange()

    result.setStart(range.startContainer, range.startOffset)
    result.setEnd(range.endContainer, range.endOffset)

    return result
  } catch {
    return undefined
  }
}

function rectOf(range: StaticRange): DOMRect | undefined {
  const rects = live(range)?.getClientRects()

  return rects?.[0]
}

/** A turn's marks: read with room for `limit`; when `complete` is false the turn has more than it holds, and is read again if more room comes. */
type Entry = { id: string; ranges: StaticRange[]; complete: boolean; limit: number }

type Match = { key: string; range: StaticRange }

export type SessionFind = ReturnType<typeof createSessionFind>

/**
 * The find of one session's conversation. `more` and `loadAll` are the session's history: the first query loads all of it (the
 * messages that are not on screen yet are found too) and says so while it does. The conversation's own scroller comes in
 * through `attach`, and the bar through `input`.
 *
 * The matches are the text on screen: a block that is folded away holds none (it is not opened for a match). They are kept as
 * ranges per message and measured again when a message changes, at most once a frame; the current match is held by its key (the
 * id of its turn and its place in that turn), so it stays the same match while the history is loaded above it or a reply grows below.
 * A change of the conversation never scrolls; what the person does (a query, a step, opening the bar) does.
 */
export function createSessionFind(input: {
  id: () => string | undefined
  more: (id: string) => boolean
  loadAll: (id: string, signal: AbortSignal) => Promise<void>
  /** Where focus goes when the bar closes and nothing that had it is left; `page` is the conversation's own page. */
  fallback?: (page: Element | null) => HTMLElement | null | undefined
}) {
  const [scroller, setScroller] = createSignal<HTMLElement>()
  const [open, setOpen] = createSignal(false)
  const [query, setQueryState] = createSignal("")
  const [total, setTotal] = createSignal(0)
  const [index, setIndex] = createSignal(-1)
  const [capped, setCapped] = createSignal(false)
  const [history, setHistory] = createSignal<"idle" | "loading" | "error">("idle")

  const everything = typeof Highlight === "undefined" ? undefined : new Highlight()
  const current = typeof Highlight === "undefined" ? undefined : new Highlight()

  if (current) current.priority = 1

  const turns = new Map<Element, Entry>()
  const dirty = new Set<Element>()
  const jumps = new Set<() => void>()
  let matches: Match[] = []
  let active: string | undefined
  let everyTurn = true
  let kick: "reveal" | undefined
  let hold = 0
  let holdTimer: ReturnType<typeof setTimeout> | undefined
  let frame = 0
  let field: HTMLInputElement | undefined
  let focusNext = false
  let restore: HTMLElement | undefined
  let load: AbortController | undefined
  // What the marks of the current match are surrounded by and how far it is from the end of the list: the way back to it when its
  // key is gone (a turn that took another id when the history came in above it).
  let activeContext: string | undefined
  let activeFromEnd = 0
  // The current match is not known yet: its turn is drawn again after the history came in. The count shows the last number meanwhile.
  let pending = false
  let painted = new Set<StaticRange>()

  const needle = () => (query().trim() ? fold(query()).text : "")

  const column = () => scroller()?.querySelector<HTMLElement>("[data-quiet='column']") ?? undefined

  const marks = () => (typeof CSS !== "undefined" ? CSS.highlights : undefined)

  // Only the marks this bar put there: another pane's bar may hold the same names.
  const unmark = () => {
    const set = marks()

    if (set?.get(MATCH) === everything) set?.delete(MATCH)

    if (set?.get(CURRENT) === current) set?.delete(CURRENT)

    everything?.clear()
    current?.clear()
    painted = new Set()
  }

  const settling = () => history() === "loading" || performance.now() < hold

  const endHold = () => {
    hold = 0
    clearTimeout(holdTimer)
    holdTimer = undefined
  }

  const paintCurrent = () => {
    current?.clear()

    const match = matches[index()]

    if (match) current?.add(match.range)
  }

  /**
   * Brings the match into view: first in every block on the way that scrolls by itself (a long output, a wide code block), each way
   * on its own, then in the middle of the conversation, by where it is then. With `onlyHidden`, only when it is not well in view.
   */
  const reveal = (at: number, onlyHidden: boolean) => {
    const page = scroller()
    const match = matches[at]
    const range = match && live(match.range)

    if (!page || !match || !range) return

    for (let up = range.startContainer.parentElement; up && up !== page; up = up.parentElement) {
      const style = getComputedStyle(up)
      const down = up.scrollHeight > up.clientHeight && /auto|scroll/.test(style.overflowY)
      const across = up.scrollWidth > up.clientWidth && /auto|scroll/.test(style.overflowX)

      if (!down && !across) continue

      const side = up.getBoundingClientRect()
      let now = range.getClientRects()[0]

      if (!now) break

      if (down && (now.top < side.top || now.bottom > side.bottom)) {
        up.scrollTop += now.top + now.height / 2 - (side.top + side.height / 2)
        now = range.getClientRects()[0] ?? now
      }

      if (across) {
        if (now.right > side.right) up.scrollLeft += now.right - side.right + side.width / 4
        else if (now.left < side.left) up.scrollLeft -= side.left - now.left + side.width / 4
      }
    }

    const rect = range.getClientRects()[0]

    if (!rect) return

    const box = page.getBoundingClientRect()
    const edge = Math.min(64, box.height / 4)

    if (onlyHidden && rect.top >= box.top + edge && rect.bottom <= box.bottom - edge) return

    page.scrollTo({ top: page.scrollTop + rect.top + rect.height / 2 - (box.top + box.height / 2), behavior: "instant" })

    // What follows the end of the conversation must not undo the jump.
    jumps.forEach((jump) => jump())
  }

  const choose = (at: number) => {
    const match = matches[at]

    active = match?.key
    activeFromEnd = matches.length - 1 - at
    activeContext = match ? contextOf(textOf(match.range.startContainer), match.range.startOffset, textOf(match.range.endContainer), match.range.endOffset) : undefined
    pending = false
    setIndex(at)
    paintCurrent()
  }

  /** The match nearest to what the person sees now. */
  const nearestToView = () => {
    const page = scroller()

    if (!page || !matches.length) return -1

    const box = page.getBoundingClientRect()

    return nearest(
      matches.length,
      (at) => {
        const rect = rectOf(matches[at]!.range)

        return rect ? { top: rect.top, bottom: rect.bottom } : { top: box.top, bottom: box.top }
      },
      { top: box.top, bottom: box.bottom },
    )
  }

  const run = () => {
    frame = 0

    const root = column()
    const text = needle()

    if (!open() || !root || !text) {
      matches = []
      turns.clear()
      dirty.clear()
      everyTurn = true
      everything?.clear()
      painted = new Set()
      current?.clear()
      pending = false
      batch(() => {
        setTotal(0)
        setIndex(-1)
        setCapped(false)
      })

      return
    }

    if (everyTurn) turns.clear()
    everyTurn = false

    const order = Array.from(root.querySelectorAll<HTMLElement>(`[${TURN}]`))
    const present = new Set<Element>(order)

    for (const element of turns.keys()) {
      if (!present.has(element)) turns.delete(element)
    }

    const seen = new Map<string, number>()
    const next: Match[] = []
    let full = false

    for (const element of order) {
      const id = element.getAttribute(TURN) ?? ""
      const duplicate = seen.get(id) ?? 0

      seen.set(id, duplicate + 1)

      const budget = MAX_MATCHES - next.length

      if (budget <= 0) {
        // The cap is reached: the turns after it are not read, but one more match anywhere makes the count "10,000+".
        if (dirty.delete(element)) turns.delete(element)

        if (scan(element, text, 1).ranges.length) full = true

        if (full) break

        continue
      }

      let entry = turns.get(element)

      if (!entry || entry.id !== id || dirty.has(element) || (!entry.complete && budget > entry.limit)) {
        const read = scan(element, text, budget)

        entry = { id, ranges: read.ranges, complete: !read.cut, limit: budget }
        turns.set(element, entry)
      }

      dirty.delete(element)

      entry.ranges.forEach((range, nth) => {
        if (nth >= budget) {
          full = true

          return
        }

        next.push({ key: keyOf(id, nth, duplicate), range })
      })

      if (!entry.complete) full = true
    }

    matches = next

    const found = new Map(next.map((match, at) => [match.key, at]))
    let at = active === undefined ? -1 : (found.get(active) ?? -1)
    let waiting = false

    if (at < 0 && active !== undefined && activeContext !== undefined) {
      // The key is gone, but the match may be the same: its turn took another id, or is drawn anew. Found by what is around it.
      at = sameContext(
        next.map((match) => contextOf(textOf(match.range.startContainer), match.range.startOffset, textOf(match.range.endContainer), match.range.endOffset)),
        activeContext,
        activeFromEnd,
      )
    }

    if (at < 0 && active !== undefined && settling()) {
      // The history has just come in and its text is still being drawn: the match is held, not given to another one. When the
      // time is up the nearest to the view is taken.
      waiting = true
      clearTimeout(holdTimer)

      if (history() !== "loading") holdTimer = setTimeout(schedule, Math.max(0, hold - performance.now()) + 16)
    } else if (at < 0) {
      at = nearestToView()
    }

    batch(() => {
      setTotal(next.length)
      setCapped(full)

      if (waiting) {
        pending = true
        current?.clear()
      } else {
        choose(at)
      }
    })

    if (everything) {
      const wanted = new Set<StaticRange>()

      next.forEach((match) => wanted.add(match.range))
      painted.forEach((range) => {
        if (!wanted.has(range)) everything.delete(range)
      })
      wanted.forEach((range) => {
        if (!painted.has(range)) everything.add(range)
      })
      painted = wanted
    }

    // Revealed only for what the person did: a query, the bar opened, the history that came in for their query. The history
    // is still settling for a moment after (its markdown renders later and moves what is above), so the match is kept in view.
    if (!waiting && at >= 0 && (kick || performance.now() < hold)) reveal(at, true)

    if (!waiting) kick = undefined
  }

  const schedule = () => {
    if (frame || !open()) return
    frame = requestAnimationFrame(run)
  }

  const restart = () => {
    everyTurn = true
    active = undefined
    kick = "reveal"
    schedule()
  }

  // The conversation changes (a reply streams, a message is added or loaded, a block is opened): the messages that did are read
  // again, in the next frame. The bar is outside the column, so its own text never comes back through here.
  createEffect(() => {
    const root = open() ? (scroller(), column()) : undefined

    if (!root || typeof MutationObserver === "undefined") return

    const observer = new MutationObserver((records) => {
      for (const record of records) {
        const node = record.target instanceof Element ? record.target : record.target.parentElement
        const turn = node?.closest(`[${TURN}]`)

        if (turn) dirty.add(turn)
      }

      schedule()
    })

    observer.observe(root, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: [TURN] })
    onCleanup(() => observer.disconnect())
  })

  // The person takes over the scroll (the wheel, a touch, a press on the scroll bar or in the text, a key that scrolls): the time
  // the match is kept in view after the history is over, and a search does not pull the view back.
  createEffect(() => {
    const page = open() ? scroller() : undefined

    if (!page) return

    const release = () => endHold()

    const key = (event: KeyboardEvent) => {
      if (isScrollKey(event)) endHold()
    }

    page.addEventListener("wheel", release, { passive: true })
    page.addEventListener("touchstart", release, { passive: true })
    page.addEventListener("pointerdown", release)
    document.addEventListener("keydown", key, true)
    onCleanup(() => {
      page.removeEventListener("wheel", release)
      page.removeEventListener("touchstart", release)
      page.removeEventListener("pointerdown", release)
      document.removeEventListener("keydown", key, true)
    })
  })

  const stopLoading = () => {
    load?.abort()
    load = undefined
  }

  const loadHistory = () => {
    const id = input.id()

    if (!id || load) return

    if (!input.more(id)) return setHistory("idle")

    const own = new AbortController()

    load = own
    setHistory("loading")

    input.loadAll(id, own.signal).then(
      () => {
        if (own.signal.aborted) return
        load = undefined

        // The history is whole when the session has no page before it; a load that left one behind (the transcript was read again
        // meanwhile) is not, and is offered again.
        if (input.more(id)) return setHistory("error")

        hold = performance.now() + 800
        kick = "reveal"
        setHistory("idle")
        schedule()
      },
      () => {
        if (own.signal.aborted) return
        load = undefined
        setHistory("error")
      },
    )
  }

  const focusField = () =>
    queueMicrotask(() => {
      field?.focus()
      field?.select()
    })

  const close = () => {
    if (!open()) return

    const back = restore

    restore = undefined
    stopLoading()
    cancelAnimationFrame(frame)
    frame = 0
    endHold()
    focusNext = false
    pending = false
    unmark()
    matches = []
    turns.clear()
    dirty.clear()
    everyTurn = true
    batch(() => {
      setOpen(false)
      setHistory("idle")
      setTotal(0)
      setIndex(-1)
      setCapped(false)
    })

    const target = back?.isConnected ? back : input.fallback?.(scroller()?.closest(".q-page") ?? null)

    target?.focus()
  }

  const show = () => {
    if (!open()) {
      const focused = document.activeElement

      restore = focused instanceof HTMLElement && focused !== document.body ? focused : undefined

      const set = marks()

      shown = new WeakMap()

      if (set && everything && current) {
        set.set(MATCH, everything)
        set.set(CURRENT, current)
      }

      focusNext = true
      setOpen(true)

      if (query().trim()) {
        restart()
        loadHistory()
      }
    } else {
      focusField()
    }
  }

  const setQuery = (value: string) => {
    setQueryState(value)

    if (!value.trim()) {
      stopLoading()
      setHistory("idle")
    } else {
      loadHistory()
    }

    restart()
  }

  const go = (direction: 1 | -1) => {
    const at = step(pending ? nearestToView() : untrack(index), matches.length, direction)

    if (at < 0) return

    choose(at)
    reveal(at, false)
  }

  // Another session is another conversation: nothing of this query, marks or load stays.
  createEffect(
    on(
      input.id,
      () => {
        close()
        setQueryState("")
      },
      { defer: true },
    ),
  )

  onCleanup(() => {
    stopLoading()
    cancelAnimationFrame(frame)
    endHold()
    unmark()
  })

  return {
    open,
    query,
    setQuery,
    /** How many matches there are, and which is the current one (1 to `total`, 0 for none). */
    total,
    current: () => Math.min(index() + 1, total()),
    /** The count may still grow: the history is loading or failed to load, or the matches were cut at `MAX_MATCHES`. */
    unsure: () => history() !== "idle" || capped(),
    capped,
    history,
    retry: loadHistory,
    show,
    close,
    next: () => go(1),
    previous: () => go(-1),
    attach: setScroller,
    // The field takes the focus when the bar is opened, not each time it is mounted again: the person may be in the composer.
    field: (element: HTMLInputElement) => {
      field = element

      if (!focusNext) return

      focusNext = false
      focusField()
    },
    /** `jump` runs right after the conversation scrolled for a match, so whatever keeps the reader's place can take the new one. */
    onJump: (jump: () => void) => {
      jumps.add(jump)

      return () => jumps.delete(jump)
    },
  }
}
