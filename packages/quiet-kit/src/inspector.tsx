import { Show, splitProps, type JSX } from "solid-js"
import "./overlay.css"
import "./inspector.css"

// A side panel made of stacked sections: the panel itself with its width, a meter (a labelled bar for a share of something), and a
// row that is one button. Sections are the kit's `Section`, boxed items are `Card`s.

type Quiet = { quiet?: string }

/**
 * An aside with the look of a popover panel (`overlay.css`) at the width of a panel (340), as tall as its column, scrolling inside.
 * Its children are sections, one after the other with the space of a block between them. A parent that already draws a frame of
 * its own can drop this one by overriding `.qk-inspector`.
 */
export function InspectorPanel(props: Quiet & { label: string; children?: JSX.Element }) {
  return (
    <aside class="qk-panel qk-inspector" aria-label={props.label} data-quiet={props.quiet}>
      {props.children}
    </aside>
  )
}

/**
 * A thin bar filled to `percent` (0 to 100) with a line of text at each end under it (what is used, what is left). It is a
 * section of the panel; the panel pushes it to the bottom. The fill is drawn from a custom property, so the width is data, not style.
 * `level` colors the fill: `warn` in the warning color, `high` in the danger color (a limit that is nearly used up).
 *
 * With a `label` the bar is a `role="meter"` that a screen reader announces by that name, its value and `valueText`. The color is
 * never the only carrier of the level, so a caller that sets `level` also sets `valueText` with the level in words. Without a
 * `label` the bar is decoration (`aria-hidden`) and the text lines under it carry the meaning.
 */
export function Meter(
  props: Quiet & {
    percent: number
    left?: JSX.Element
    right?: JSX.Element
    level?: "ok" | "warn" | "high"
    /** The accessible name of the bar (what it measures). Makes the bar a `meter` for assistive technology. */
    label?: string
    /** The value in words, with the level ("82%, close to the limit"). Defaults to the percent. */
    valueText?: string
  },
) {
  const value = () => Math.round(Math.min(100, Math.max(0, props.percent)))
  const fill = () => `${value()}%`

  return (
    <section class="qk-meter" data-quiet={props.quiet}>
      <div
        class="qk-meter-track"
        role={props.label ? "meter" : undefined}
        aria-hidden={props.label ? undefined : "true"}
        aria-label={props.label}
        aria-valuemin={props.label ? 0 : undefined}
        aria-valuemax={props.label ? 100 : undefined}
        aria-valuenow={props.label ? value() : undefined}
        aria-valuetext={props.label ? (props.valueText ?? `${value()}%`) : undefined}
      >
        <div class="qk-meter-fill" data-level={props.level} style={{ "--qk-meter": fill() }} />
      </div>
      <div class="qk-meter-text">
        <span>{props.left}</span>
        <span>{props.right}</span>
      </div>
    </section>
  )
}

/**
 * A row that is one button: a title line with what stands at its end (a state), and under it a quieter line (a branch, a pull
 * request). The title is underlined on hover and focus; a row with nothing to open is plain text (`disabled`).
 */
export function RowButton(
  props: Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "title"> &
    Quiet & {
      title: JSX.Element
      /** At the end of the title line, never cut. */
      end?: JSX.Element
      /** The quieter line under the title. */
      meta?: JSX.Element
      /** The title starts with a mark (a status dot): the quieter line lines up with the text after it. */
      marked?: boolean
    },
) {
  const [own, rest] = splitProps(props, ["title", "end", "meta", "marked", "quiet", "class", "type"])

  return (
    <button
      {...rest}
      type={own.type ?? "button"}
      class={own.class ? `qk-row-button ${own.class}` : "qk-row-button"}
      data-marked={own.marked ? "" : undefined}
      data-quiet={own.quiet}
    >
      <span class="qk-row-button-line">
        <span class="qk-row-button-title">{own.title}</span>
        <Show when={own.end}>
          <span class="qk-row-button-end">{own.end}</span>
        </Show>
      </span>
      <Show when={own.meta}>
        <span class="qk-row-button-meta">{own.meta}</span>
      </Show>
    </button>
  )
}
