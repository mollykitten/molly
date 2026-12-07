import { Mascot } from "@molly/quiet-kit/mascot"
import { startupMark, type Platform } from "@opencode/app/desktop"
import { onCleanup, onMount } from "solid-js"
import "./splash.css"

/**
 * molly's startup splash: Molly the sitting cat on the Quiet background, with a small mono wordmark. It follows the
 * system theme (see splash.css) and has no glow. On a first launch the cat fades in, and the startup machine waits for
 * that fade (`onDrawEnd`) before it lets the splash go; on every other launch the splash is a still frame.
 */
export function LoadingSplash(props: {
  deep: boolean
  firstLaunch: boolean
  platform: Platform
  drawingPaused: boolean
  onDrawStart: () => void
  onDrawEnd: () => void
}) {
  onMount(() => {
    startupMark("splash")

    if (!props.drawingPaused) return
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")

    const start = () => {
      if (document.visibilityState !== "visible" || !document.hasFocus()) return
      props.onDrawStart()

      if (motion.matches) props.onDrawEnd()
    }

    window.addEventListener("focus", start)
    document.addEventListener("visibilitychange", start)
    motion.addEventListener("change", start)
    start()
    onCleanup(() => {
      window.removeEventListener("focus", start)
      document.removeEventListener("visibilitychange", start)
      motion.removeEventListener("change", start)
    })
  })

  return (
    <div
      data-component="startup-splash"
      data-first-launch={props.firstLaunch ? "true" : "false"}
      data-drawing={props.drawingPaused ? "pending" : "running"}
      aria-hidden="true"
      onAnimationEnd={(event) => {
        if (event.animationName === "molly-splash-in") props.onDrawEnd()
      }}
    >
      <div data-slot="splash-mascot">
        <Mascot />
      </div>
      <span data-slot="splash-wordmark">molly</span>
    </div>
  )
}
