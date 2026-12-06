import { createSignal, onCleanup, onMount } from "solid-js"
import { observeReducedMotion, prefersReducedMotion } from "@opencode/ui/motion"
import { MASCOT_METRICS, flicker, mascotGlyphs, mascotText } from "../mascot/mask"
import "./mascot.css"

/**
 * Molly, the sitting cat: a silhouette of characters that flicker. The one place she is drawn (Home, the first run, About,
 * the notices). Every row is padded to the same width and the block is centred as a whole, never line by line, so the
 * silhouette is the same wherever it sits. Still under reduced motion; `still` keeps her calm for screens with bad news.
 */
export function Mascot(props: { accent?: string; still?: boolean }) {
  const glyphs = mascotGlyphs()
  const draw = () =>
    mascotText(glyphs)
      .split("\n")
      .map((line) => line.padEnd(MASCOT_METRICS.cols))
      .join("\n")
  const [text, setText] = createSignal(draw())

  onMount(() => {
    let timer: ReturnType<typeof setInterval> | undefined

    const sync = () => {
      clearInterval(timer)
      timer = undefined

      if (props.still || prefersReducedMotion()) return

      timer = setInterval(() => {
        if (document.hidden) return

        flicker(glyphs)
        setText(draw())
      }, 140)
    }

    sync()
    onCleanup(observeReducedMotion(sync))
    onCleanup(() => clearInterval(timer))
  })

  return (
    <pre
      class="qk-mascot"
      aria-hidden="true"
      data-quiet="mascot"
      data-component="quiet-mascot"
      style={props.accent ? { color: props.accent } : undefined}
    >
      {text()}
    </pre>
  )
}
