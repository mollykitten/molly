import { createSignal, onCleanup, onMount } from "solid-js"
import { observeReducedMotion, prefersReducedMotion } from "@opencode/ui/motion"
import { flicker, mascotGlyphs, mascotText } from "./mask"
import "./mascot.css"

/**
 * Molly, the sitting cat: a silhouette of characters that flicker. Still under reduced motion, and `still` keeps her
 * calm for screens that carry bad news.
 */
export function QuietMascot(props: { accent?: string; still?: boolean }) {
  const glyphs = mascotGlyphs()
  const [text, setText] = createSignal(mascotText(glyphs))

  onMount(() => {
    let timer: ReturnType<typeof setInterval> | undefined

    const sync = () => {
      clearInterval(timer)
      timer = undefined

      if (props.still || prefersReducedMotion()) return

      timer = setInterval(() => {
        if (document.hidden) return

        flicker(glyphs)
        setText(mascotText(glyphs))
      }, 140)
    }

    sync()
    onCleanup(observeReducedMotion(sync))
    onCleanup(() => clearInterval(timer))
  })

  return (
    <pre
      aria-hidden="true"
      data-quiet="mascot"
      data-component="quiet-mascot"
      style={props.accent ? { color: props.accent } : undefined}
    >
      {text()}
    </pre>
  )
}
