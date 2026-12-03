import { onCleanup, onMount } from "solid-js"
import { createKeyed } from "@opencode/plugin/gui"
import { observeReducedMotion, prefersReducedMotion } from "@opencode/ui/motion"
import { AsciiField, type Field, type FieldOptions } from "./field.js"
import { watchAway } from "./idle"

/**
 * One canvas drawn by the live background engine. The engine reads `options` on every frame, so a change applies
 * live. Reduced motion means the OS setting or the app's own: then it draws still frames, and the field starts over
 * when either setting changes. A still frame is drawn again on a resize.
 */
export function FieldCanvas(props: { options: () => FieldOptions; component: "ambient-field" | "ambient-preview-field" }) {
  let canvas: HTMLCanvasElement | undefined
  let field: Field | undefined

  const run = () => {
    field?.stop()
    field = AsciiField.create({ canvas: () => canvas ?? null, options: props.options, reduce: prefersReducedMotion })
    field.start()
  }

  onMount(() => {
    run()
    onCleanup(observeReducedMotion(run))

    // Hidden or unfocused for a while: stop the loop (the last frame stays), and start the same field again on return.
    // Under reduced motion there is no loop to stop.
    onCleanup(
      watchAway({
        pause: () => {
          if (!field?.reduce) field?.stop()
        },
        resume: () => field?.start(),
      }),
    )

    if (!canvas) return

    const observer = new ResizeObserver(() => {
      if (field?.reduce) field.draw()
    })

    observer.observe(canvas)
    onCleanup(() => observer.disconnect())
  })

  onCleanup(() => field?.stop())

  // Syncs the canvas with the settings when the engine is not running a loop.
  createKeyed(props.options, () => {
    if (field?.reduce) field.draw()
  })

  return <canvas ref={canvas} data-component={props.component} aria-hidden="true" />
}
