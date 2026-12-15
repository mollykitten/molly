import { onCleanup } from "solid-js"
import { HISTORY_SCROLL_THRESHOLD } from "@/session/timeline/history-machine"
import type { SessionTimelineInteraction } from "@/session/timeline/interaction"
import { createPlace } from "./place"

/** How close to the end still counts as being there. */
const END_SLACK = 120

/**
 * The reader's place in a session's conversation. While they are at its end the end stays in view; a reply's markdown
 * renders after the turns change and grows as it does, so this watches the column's size, which every change to the
 * conversation moves. Once they scroll up nothing pulls them back, the line they read stays put, and near the top the
 * older messages load. The flag is their position before the column grew: measured after, a tall block would look like
 * scrolling up.
 */
export function createReader(timeline: Pick<SessionTimelineInteraction, "follow" | "view">) {
  let settle = () => {}

  let jumped = () => {}

  let reset = () => {}

  return {
    /** Holds the reader's place at once after older messages land, without waiting for the next frame. */
    settle: () => settle(),
    /**
     * The reader was taken to another place (a jump to a match): that is their place now. The scroll event would say so too
     * late for what grows before it, and never comes for a jump that had nowhere to go.
     */
    jumped: () => jumped(),
    /** Another session is shown in the same body: it opens at its end. */
    reset: () => reset(),
    /** Takes the scroller; the body mounts once the session is ready. */
    ref(element: HTMLDivElement) {
      const column = element.querySelector("[data-quiet='column']")

      if (!column || typeof ResizeObserver === "undefined") return
      const place = createPlace(element, column)
      let following = true

      // The very top of a view that overflows is never its end, however little it overflows by.
      const atEnd = () =>
        (element.scrollTop >= 1 || element.scrollHeight <= element.clientHeight + 1) &&
        element.scrollHeight - element.scrollTop - element.clientHeight < END_SLACK

      // Where the view was last seen: a reader leaves the end only by moving up from it.
      let seen = element.scrollTop

      const toEnd = () => {
        element.scrollTo({ top: element.scrollHeight })
        seen = element.scrollTop
      }

      const keep = () => place.hold(!following)

      const scrolled = () => {
        keep()
        const up = element.scrollTop < seen
        seen = element.scrollTop

        // Short of the end without having moved up: the conversation grew before this event came (an older page landed, the
        // markdown of another session rendered). Taken there from here, since the column may be as tall as when it was last
        // measured, and then its size says nothing.
        if (following && !up && !atEnd()) toEnd()
        following = atEnd()
        timeline.follow.dispatch({ type: following ? "follow" : "detach" })
        timeline.view.onHistoryScroll()
      }

      // At the very top, or in a view too short to scroll, nothing moves: a wheel is the only sign that the reader asks for
      // more again. The page's own follow state is set again first, since sending a message turns it to following.
      const wheeled = (event: WheelEvent) => {
        if (event.deltaY >= 0 || element.scrollTop >= HISTORY_SCROLL_THRESHOLD) return
        timeline.follow.dispatch({ type: following ? "follow" : "detach" })
        timeline.view.onHistoryScroll()
        timeline.view.contentResized()
      }

      const grown = new ResizeObserver(() => {
        // At the end there is no line to hold, and a streaming reply would have it measured on every frame.
        if (following) toEnd()
        else keep()
        timeline.view.contentResized()
      })

      // A taller view may no longer be filled by the messages loaded.
      const resized = new ResizeObserver(() => timeline.view.contentResized())

      const release = timeline.view.setHistoryScroller(element)
      element.addEventListener("scroll", scrolled, { passive: true })
      element.addEventListener("wheel", wheeled, { passive: true })
      grown.observe(column)
      resized.observe(element)

      settle = keep

      jumped = () => {
        place.hold(false)
        seen = element.scrollTop
        following = atEnd()
        timeline.follow.dispatch({ type: following ? "follow" : "detach" })
      }

      reset = () => {
        following = true
        toEnd()
        // What the view shows next is another session's, maybe a shorter one: the reader did not move it up.
        seen = 0
      }

      onCleanup(() => {
        settle = () => {}

        jumped = () => {}

        reset = () => {}

        release()
        element.removeEventListener("scroll", scrolled)
        element.removeEventListener("wheel", wheeled)
        grown.disconnect()
        resized.disconnect()
      })
    },
  }
}
