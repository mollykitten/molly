import { onCleanup, onMount } from "solid-js"
import { createKeyed } from "@opencode/plugin/gui"
import { AsciiField, type Field, type FieldOptions } from "./field.js"

/**
 * One canvas drawn by the live background engine. The engine reads `options` on every frame, so a change applies
 * live; under reduced motion it draws still frames, so a change redraws one.
 */
export function FieldCanvas(props: { options: () => FieldOptions; component: "ambient-field" | "ambient-preview-field" }) {
  let canvas: HTMLCanvasElement | undefined
  let field: Field | undefined

  onMount(() => {
    field = AsciiField.create({ canvas: () => canvas ?? null, options: props.options })
    field.start()
  })

  onCleanup(() => field?.stop())

  // Syncs the canvas with the settings when the engine is not running a loop.
  createKeyed(props.options, () => {
    if (field?.reduce) field.draw()
  })

  return <canvas ref={canvas} data-component={props.component} aria-hidden="true" />
}
