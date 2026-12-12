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

  return {
    /** Holds the reader's place at once after older messages land, without waiting for the next frame. */
    settle: () => settle(),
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

      const keep = () => place.hold(!following)

      const scrolled = () => {
        keep()
        following = atEnd()
        timeline.follow.dispatch({ type: following ? "follow" : "detach" })
        timeline.view.onHistoryScroll()
      }

      // At the very top nothing scrolls, so a wheel there is the only sign that the reader asks for more again.
      const wheeled = (event: WheelEvent) => {
        if (event.deltaY < 0 && element.scrollTop < HISTORY_SCROLL_THRESHOLD) timeline.view.onHistoryScroll()
      }

      const grown = new ResizeObserver(() => {
        if (following) element.scrollTo({ top: element.scrollHeight })
        keep()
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

      onCleanup(() => {
        settle = () => {}

        release()
        element.removeEventListener("scroll", scrolled)
        element.removeEventListener("wheel", wheeled)
        grown.disconnect()
        resized.disconnect()
      })
    },
  }
}
