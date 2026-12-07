import { Show, splitProps, type JSX } from "solid-js"
import "./overlay.css"
import "./inspector.css"

// The pieces of the session inspector (the panel at the right of a session) that no other screen has: the panel itself with its
// width, a meter, and a row that is one button. Its sections are the kit's `Section`, its asks and learned skills are `Card`s.

type Quiet = { quiet?: string }

/**
 * The inspector's aside: the look of a popover panel (`overlay.css`) at the width of a panel (340), as tall as its column, scrolling
 * inside. Its children are sections, one after the other with the space of a block between them. Hosts that put it in a card of
 * their own (the real session's side region) drop the frame with `.qk-inspector` from their stylesheet.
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
 */
export function Meter(props: Quiet & { percent: number; left?: JSX.Element; right?: JSX.Element }) {
  const fill = () => `${Math.min(100, Math.max(0, props.percent))}%`

  return (
    <section class="qk-meter" data-quiet={props.quiet}>
      <div class="qk-meter-track">
        <div class="qk-meter-fill" style={{ "--qk-meter": fill() }} />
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
