import { onCleanup } from "solid-js"
import { HISTORY_SCROLL_THRESHOLD } from "@/session/timeline/history-machine"
import type { SessionTimelineInteraction } from "@/session/timeline/interaction"
import { isScrollKey } from "./find"
import { createPlace } from "./place"

/** How close to the end still counts as being there. */
const END_SLACK = 120

/** How far under the top of the view a message a link names is put: clear of the find bar. */
const LINK_EDGE = 64

/** How long the column has to stay as it is before a message brought in is no longer held: its markdown renders late. */
const LINK_SETTLE_MS = 1000

/**
 * The reader's place in a session's conversation. While they are at its end the end stays in view; a reply's markdown
 * renders after the turns change and grows as it does, so this watches the column's size, which every change to the
 * conversation moves. Once they scroll up nothing pulls them back, the line they read stays put, and near the top the
 * older messages load. The flag is their position before the column grew: measured after, a tall block would look like
 * scrolling up.
 *
 * A link to a message takes them there: while it is on its way they are not at the end wherever the view is (`leave`), and
 * the message is held near the top until what is around it has rendered (`bring`). A scroll of their own calls it off.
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

  return {
    /** Holds the reader's place at once after older messages land, without waiting for the next frame. */
    settle: () => settle(),
    /**
     * The reader was taken to another place (a jump to a match): that is their place now. The scroll event would say so too
     * late for what grows before it, and never comes for a jump that had nowhere to go.
     */
    jumped: () => jumped(),
    /** A link to a message is on its way: nothing follows the end, or takes the view there, until it lands. */
    leave: () => leave(),
    /** The link is no longer on its way. Where it did not land (the message is gone), the reader is where they were. */
    back: () => back(),
    /** Takes the scroller; the body mounts once the session is ready. */
    ref(element: HTMLDivElement) {
      const column = element.querySelector("[data-quiet='column']")

      if (!column || typeof ResizeObserver === "undefined") return
      const place = createPlace(element, column)
      let following = true
      let away = false
      let held: { put: () => void; timer?: ReturnType<typeof setTimeout> } | undefined

      // The very top of a view that overflows is never its end, however little it overflows by.
      const atEnd = () =>
        (element.scrollTop >= 1 || element.scrollHeight <= element.clientHeight + 1) &&
        element.scrollHeight - element.scrollTop - element.clientHeight < END_SLACK

      const keep = () => place.hold(!following)

      const tell = () => timeline.follow.dispatch({ type: following ? "follow" : "detach" })

      const letGo = () => {
        clearTimeout(held?.timer)
        held = undefined
      }

      /** Where the view is now is the reader's place. */
      const stay = () => {
        away = false
        place.hold(false)
        following = atEnd()
        tell()
      }

      const rest = () => {
        if (!held) return
        clearTimeout(held.timer)
        held.timer = setTimeout(letGo, LINK_SETTLE_MS)
      }

      const scrolled = () => {
        keep()
        following = !away && atEnd()
        tell()
        timeline.view.onHistoryScroll()
      }

      // At the very top, or in a view too short to scroll, nothing moves: a wheel is the only sign that the reader asks for
      // more again. The page's own follow state is set again first, since sending a message turns it to following.
      const wheeled = (event: WheelEvent) => {
        if (event.deltaY >= 0 || element.scrollTop >= HISTORY_SCROLL_THRESHOLD) return
        tell()
        timeline.view.onHistoryScroll()
        timeline.view.contentResized()
      }

      // The reader takes the scroll over: a message held for them is let go, and one still on its way is called off.
      const taken = (event: Event) => {
        letGo()

        if (!away) return
        away = false
        // Turned upwards they are leaving the end, though the view has not moved yet.
        following = !(event instanceof WheelEvent && event.deltaY < 0) && atEnd()
        tell()
        timeline.view.cancelSeek()
      }

      // A key scrolls the view only when it is pressed in it, or nowhere in particular: arrows in a list beside it do not.
      const pressed = (event: KeyboardEvent) => {
        const at = event.target

        if (!(at instanceof Node) || (at !== document.body && !element.contains(at))) return

        if (isScrollKey(event)) taken(event)
      }

      const grown = new ResizeObserver(() => {
        if (held) {
          held.put()
          rest()
          stay()
        }
        // At the end there is no line to hold, and a streaming reply would have it measured on every frame.
        else if (following) element.scrollTo({ top: element.scrollHeight })
        else keep()
        timeline.view.contentResized()
      })

      // A taller view may no longer be filled by the messages loaded.
      const resized = new ResizeObserver(() => timeline.view.contentResized())

      const bring = (messageID: string) => {
        const node = find(column, messageID)

        if (!node) return false

        const put = () => {
          // Looked for again each time: an older page can draw the turn anew.
          const now = find(column, messageID)

          // Gone from the column (another session is shown, the message was reverted): nothing is left to hold.
          if (!now) return letGo()
          element.scrollTop = place.top(now) - Math.min(LINK_EDGE, element.clientHeight / 4)
        }

        letGo()
        held = { put }
        put()
        stay()
        rest()

        return true
      }

      settle = keep

      jumped = () => {
        letGo()

        // Another jump takes the place of the link's.
        if (away) timeline.view.cancelSeek()
        stay()
      }

      leave = () => {
        if (away) return

        // A session opened on a link has not reached its end yet: a message that is gone leaves it there.
        if (following) element.scrollTo({ top: element.scrollHeight })
        letGo()
        away = true
        following = false
        place.hold(false)
        tell()
      }

      back = () => {
        if (!away) return
        // The last page is in but not yet measured: a message that is gone is found out in the same turn it lands.
        keep()
        stay()
      }

      const release = timeline.view.setHistoryScroller(element, bring)
      element.addEventListener("scroll", scrolled, { passive: true })
      element.addEventListener("wheel", wheeled, { passive: true })
      element.addEventListener("wheel", taken, { passive: true })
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

        letGo()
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
