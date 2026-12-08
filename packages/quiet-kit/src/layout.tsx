import { Match } from "effect"
import { createMemo, Index, Show, splitProps, type JSX } from "solid-js"
import { linkRuns } from "./links"

// Layout and text primitives. A screen spaces things with these (`gap` is a step of the space scale, 1 to 6: 4 8 12 16 24 32),
// never with a pixel value of its own.

export type Gap = 1 | 2 | 3 | 4 | 5 | 6

type Quiet = { quiet?: string }

export function Stack(props: JSX.HTMLAttributes<HTMLDivElement> & Quiet & { gap?: Gap }) {
  const [own, rest] = splitProps(props, ["gap", "quiet", "class", "children"])

  return (
    <div {...rest} class={own.class ? `qk-stack ${own.class}` : "qk-stack"} data-gap={own.gap} data-quiet={own.quiet}>
      {own.children}
    </div>
  )
}

export function Inline(
  props: JSX.HTMLAttributes<HTMLDivElement> &
    Quiet & { gap?: Gap; wrap?: boolean; align?: "start" | "end" | "baseline"; justify?: "between" | "end" },
) {
  const [own, rest] = splitProps(props, ["gap", "wrap", "align", "justify", "quiet", "class", "children"])

  return (
    <div
      {...rest}
      class={own.class ? `qk-inline ${own.class}` : "qk-inline"}
      data-gap={own.gap}
      data-wrap={own.wrap ? "" : undefined}
      data-align={own.align}
      data-justify={own.justify}
      data-quiet={own.quiet}
    >
      {own.children}
    </div>
  )
}

export type TextProps = JSX.HTMLAttributes<HTMLSpanElement> &
  Quiet & {
    /** `mono` is the mono face at the mono size (12): paths, ids, commands; `mono` the boolean keeps the current size. */
    size?: "caption" | "small" | "heading" | "mono"
    /** `accent` is the Quiet accent, `faint` quieter than `muted` (a placeholder-grade hint), `del` and `danger` the danger color. */
    tone?: "strong" | "muted" | "faint" | "accent" | "ok" | "warn" | "danger" | "del"
    mono?: boolean
    /** One line with an ellipsis. */
    clip?: boolean
    as?: "span" | "p" | "div"
  }

/** Text in a step of the type scale and a tone of the Quiet palette. */
export function Text(props: TextProps) {
  const [own, rest] = splitProps(props, ["size", "tone", "mono", "clip", "as", "quiet", "class", "children"])

  const common = () => ({
    class: own.class ? `qk-text ${own.class}` : "qk-text",
    "data-size": own.size,
    "data-tone": own.tone,
    "data-mono": own.mono ? "" : undefined,
    "data-clip": own.clip ? "" : undefined,
    "data-quiet": own.quiet,
  })

  // SAFETY: `rest` is what is left of the span attributes after `splitProps`; for `as="div"` and `as="p"` the same
  // global attributes and event handlers apply to the element they land on, and the element-specific handler types only differ in `currentTarget`.
  return (
    <>
      {Match.value(own.as).pipe(
        Match.when("div", () => (
          <div {...(rest as JSX.HTMLAttributes<HTMLDivElement>)} {...common()}>
            {own.children}
          </div>
        )),
        Match.when("p", () => (
          <p {...(rest as JSX.HTMLAttributes<HTMLParagraphElement>)} {...common()}>
            {own.children}
          </p>
        )),
        Match.orElse(() => (
          <span {...rest} {...common()}>
            {own.children}
          </span>
        )),
      )}
    </>
  )
}

/** Text for a screen reader only: the label of an empty table header or of an icon-only control. It takes no room and is not drawn. */
export function VisuallyHidden(props: { children?: JSX.Element }) {
  return <span class="qk-visually-hidden">{props.children}</span>
}

/** Mono text, the face of paths, ids, commands and numbers. */
export function Mono(props: Omit<TextProps, "mono">) {
  return <Text {...props} mono />
}

/**
 * Text as it came (a server's error, a log line) with each web address in it as a link. `onOpen` opens the address the way
 * the app opens pages outside it; without it the link opens a new window.
 */
export function LinkedText(props: { text: string; onOpen?: (href: string) => void }) {
  const runs = createMemo(() => linkRuns(props.text))

  return (
    <Index each={runs()}>
      {(run) => (
        <Show when={run().href} fallback={run().text}>
          {(href) => (
            <a
              class="qk-link"
              data-inline=""
              href={href()}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                if (!props.onOpen) return
                event.preventDefault()
                props.onOpen(href())
              }}
            >
              {run().text}
            </a>
          )}
        </Show>
      )}
    </Index>
  )
}

/**
 * An inline action that reads as a link (a retry, a "show more"); a real button underneath. In the link color, its color and
 * its place say it is an action, and it underlines on hover and focus. `tone="muted"` is nearly the text's color, so it keeps
 * a soft underline at rest; so does `inline`, for one inside a sentence ("Could not load. Retry"), as the links of a reply do.
 * `clip` cuts a long label with an ellipsis inside a narrow parent.
 */
export function LinkButton(props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & Quiet & { tone?: "muted"; inline?: boolean; clip?: boolean }) {
  const [own, rest] = splitProps(props, ["tone", "inline", "clip", "quiet", "class", "children", "type"])

  return (
    <button {...rest} type={own.type ?? "button"} class={own.class ? `qk-link ${own.class}` : "qk-link"} data-tone={own.tone} data-inline={own.inline ? "" : undefined} data-clip={own.clip ? "" : undefined} data-quiet={own.quiet}>
      {own.children}
    </button>
  )
}
