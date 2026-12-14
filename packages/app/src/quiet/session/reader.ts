import { onCleanup } from "solid-js"
import { HISTORY_SCROLL_THRESHOLD } from "@/session/timeline/history-machine"
import type { SessionTimelineInteraction } from "@/session/timeline/interaction"
import { isScrollKey } from "./find"
import { createPlace } from "./place"
import { createReaderState, transitionReader, type ReaderEvent } from "./reader-machine"

/** How close to the end still counts as being there. */
const END_SLACK = 120

/** How little may be left below the view for it to be at the very end. */
const BOTTOM_SLACK = 2

/** How far under the top of the view a message a link names is put: clear of the find bar. */
const LINK_EDGE = 64

/** How long a linked message has to stay where it is in the content before it is no longer held: markdown renders late. */
const LINK_SETTLE_MS = 1000

/**
 * The reader's place in a session's conversation. While they are at its end the end stays in view; a reply's markdown
 * renders after the turns change and grows as it does, so this watches the column's size, which every change to the
 * conversation moves. Once they scroll up nothing pulls them back, the line they read stays put, and near the top the
 * older messages load. The state is their position before the column grew: measured after, a tall block would look like
 * scrolling up (`reader-machine.ts`).
 *
 * A link to a message takes them there: while it is on its way nothing follows the end (`leave`), and the message is held
 * near the top until what is around it has rendered (`bring`). A scroll of their own calls it off.
 */
export function createReader(
  timeline: Pick<SessionTimelineInteraction, "follow" | "view">,
  /** The element in the column that shows a message. */
  find: (column: Element, messageID: string) => HTMLElement | undefined,
) {
  let settle = () => {}

  let jumped = () => {}

  let leave = () => {}

  let back = () => {}

  let reset = () => {}

  return {
    /** Holds the reader's place at once after older messages land, without waiting for the next frame. */
    settle: () => settle(),
    /**
     * The reader was moved somewhere by a jump: where they are now is their place. The scroll event that says so comes too
     * late for what grows before it, and never comes for a jump that had nowhere to go.
     */
    jumped: () => jumped(),
    /** A link to a message is on its way: nothing follows the end, or takes the view there, until it lands. */
    leave: () => leave(),
    /** The link is no longer on its way. Where it did not land (the message is gone), the reader is where they were. */
    back: () => back(),
    /** Another session is shown in the same body: it opens at its end. */
    reset: () => reset(),
    /** Takes the scroller; the body mounts once the session is ready. */
    ref(element: HTMLDivElement) {
      const column = element.querySelector("[data-quiet='column']")

      if (!column || typeof ResizeObserver === "undefined") return
      const place = createPlace(element, column)
      let state = createReaderState()
      // What the hold on a linked message runs on, while the state is `landed`.
      let hold: { put: () => void; timer?: ReturnType<typeof setTimeout> } | undefined

      const below = () => element.scrollHeight - element.scrollTop - element.clientHeight

      // The very top of a view that overflows is never its end, however little it overflows by.
      const atEnd = () =>
        element.scrollHeight <= element.clientHeight || (element.scrollTop > 0 && below() < END_SLACK)

      const bottom = () => below() <= BOTTOM_SLACK

      // Where the view was last seen: a reader leaves the end only by moving up from it.
      let seen = element.scrollTop

      const toEnd = () => {
        element.scrollTo({ top: element.scrollHeight })
        seen = element.scrollTop
      }

      const dispatch = (event: ReaderEvent) => {
        const next = transitionReader(state, event)
        state = next.state

        if (state.type !== "landed") {
          clearTimeout(hold?.timer)
          hold = undefined
        }

        if (next.cancel) timeline.view.cancelSeek()
      }

      const keep = () => place.hold(state.type === "reading" || state.type === "seeking")

      // A held message is not said to the page as either: following would drop the link's hash while they read it.
      const tell = () => {
        if (state.type === "landed") return
        timeline.follow.dispatch({ type: state.type === "end" ? "follow" : "detach" })
      }

      const scrolled = () => {
        keep()
        const up = element.scrollTop < seen
        seen = element.scrollTop

        // Short of the end without having moved up: the conversation grew before this event came (an older page landed, the
        // markdown of another session rendered). Taken there from here, since the column may be as tall as when it was last
        // measured, and then its size says nothing.
        if (state.type === "end" && !up && !atEnd()) toEnd()
        dispatch({ type: "scrolled", atEnd: atEnd(), up })
        tell()
        timeline.view.onHistoryScroll()
      }

      // At the very top no further scroll event comes: a wheel upwards there is the reader asking to load, or to try once
      // more again. The page's own follow state is set again first, since sending a message turns it to following.
      const wheeled = (event: WheelEvent) => {
        if (event.deltaY >= 0 || element.scrollTop >= HISTORY_SCROLL_THRESHOLD) return
        tell()
        timeline.view.onHistoryScroll()
        timeline.view.contentResized()
      }

      // The reader takes the scroll over: a message held for them is let go, and one still on its way is called off.
      const taken = (event: Event) => {
        if (state.type !== "landed" && state.type !== "seeking") return
        const up = event instanceof WheelEvent && event.deltaY < 0
        dispatch({ type: "taken", up, atEnd: atEnd() })
        tell()
      }

      // A key scrolls the view only when it is pressed in it, or nowhere in particular: arrows in a list beside it do not.
      const pressed = (event: KeyboardEvent) => {
        const at = event.target

        if (!(at instanceof Node) || (at !== document.body && !element.contains(at))) return

        if (isScrollKey(event)) taken(event)
      }

      const grown = new ResizeObserver(() => {
        hold?.put()

        if (state.type === "landed") {
          place.hold(false)
          dispatch({ type: "hold.grown", bottom: bottom() })
        }
        // At the end there is no line to hold, and a streaming reply would have it measured on every frame.
        else if (state.type === "end") toEnd()
        else keep()
        timeline.view.contentResized()
      })

      // A taller view may no longer be filled by the messages loaded.
      const resized = new ResizeObserver(() => timeline.view.contentResized())

      const bring = (messageID: string) => {
        if (!find(column, messageID)) return false
        let was: number | undefined

        const settled = () => {
          dispatch({ type: "hold.settled" })

          // Let go at the very end the page is not told: told to follow, it would drop the link just followed.
          if (state.type === "reading") tell()
        }

        const put = () => {
          // Looked for again each time: an older page can draw the turn anew.
          const now = find(column, messageID)

          // Gone from the column (another session is shown, the message was reverted): nothing is left to hold.
          if (!now) return settled()
          const top = place.top(now)

          // Only what moves the message keeps it held: a reply streaming below it does not.
          if (top !== was && hold) {
            clearTimeout(hold.timer)
            hold.timer = setTimeout(settled, LINK_SETTLE_MS)
          }

          was = top
          element.scrollTop = top - Math.min(LINK_EDGE, element.clientHeight / 4)
        }

        dispatch({ type: "link.landed", bottom: false })
        clearTimeout(hold?.timer)
        hold = { put }
        put()
        dispatch({ type: "hold.grown", bottom: bottom() })
        place.hold(false)

        return true
      }

      settle = () => {
        if (state.type === "landed") hold?.put()
        else keep()
      }

      jumped = () => {
        place.hold(false)
        seen = element.scrollTop
        dispatch({ type: "jumped", atEnd: atEnd() })
        tell()
      }

      leave = () => {
        if (state.type === "seeking") return

        // A session opened on a link has not reached its end yet: a message that is gone leaves it there.
        if (state.type === "end") toEnd()
        place.hold(false)
        dispatch({ type: "link.left" })
        tell()
      }

      back = () => {
        if (state.type !== "seeking") return

        // They were at the end and are there again, whatever landed meanwhile.
        if (state.ended) toEnd()
        // The last page is in but not yet measured: a message that is gone is found out in the same turn it lands.
        else keep()
        place.hold(false)
        dispatch({ type: "link.missed", atEnd: atEnd() })
        tell()
      }

      reset = () => {
        dispatch({ type: "session.changed" })
        toEnd()
        // What the view shows next is another session's, maybe a shorter one: the reader did not move it up.
        seen = 0
      }

      const release = timeline.view.setHistoryScroller(element, bring)
      element.addEventListener("scroll", scrolled, { passive: true })
      element.addEventListener("wheel", taken, { passive: true })
      element.addEventListener("wheel", wheeled, { passive: true })
      element.addEventListener("touchstart", taken, { passive: true })
      element.addEventListener("pointerdown", taken)
      document.addEventListener("keydown", pressed, true)
      grown.observe(column)
      resized.observe(element)

      // The link was on its way before this body was there.
      if (timeline.view.seeking()) leave()

      onCleanup(() => {
        settle = () => {}

        jumped = () => {}

        leave = () => {}

        back = () => {}

        reset = () => {}

        clearTimeout(hold?.timer)
        release()
        element.removeEventListener("scroll", scrolled)
        element.removeEventListener("wheel", wheeled)
        element.removeEventListener("wheel", taken)
        element.removeEventListener("touchstart", taken)
        element.removeEventListener("pointerdown", taken)
        document.removeEventListener("keydown", pressed, true)
        grown.disconnect()
        resized.disconnect()
      })
    },
  }
}
