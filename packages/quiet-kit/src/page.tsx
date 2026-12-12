import { createContext, Show, splitProps, useContext, type JSX } from "solid-js"

// The frame of every Settings page and of the setup's steps: one column, one left edge, one rhythm between blocks, one grid for
// a label and its control. Pages put content in these and say nothing about space.

/** The title of a page or of a step: the largest text of a screen. `display` is the welcome step's. */
export function PageTitle(props: JSX.HTMLAttributes<HTMLHeadingElement> & { quiet?: string; display?: boolean }) {
  const [own, rest] = splitProps(props, ["quiet", "display", "class", "children"])

  return (
    <h1 {...rest} class={own.class ? `qk-page-title ${own.class}` : "qk-page-title"} data-size={own.display ? "display" : undefined} data-quiet={own.quiet}>
      {own.children}
    </h1>
  )
}

export type SettingsPageProps = {
  title?: string
  description?: JSX.Element
  /** The page's `data-page` key (the route, the e2e and the fidelity scripts find the page by it). */
  page?: string
  /** What sits at the right of the title (a button or two). */
  actions?: JSX.Element
  /** The column inside something that owns the padding and the width (the setup, a dialog). */
  embedded?: boolean
  /** `prose` is the narrow reading column (About, a form); the default is the full settings column. */
  width?: "prose"
  quiet?: string
  children?: JSX.Element
} & Omit<JSX.HTMLAttributes<HTMLDivElement>, "title">

const HeadControl = createContext<() => (() => JSX.Element) | undefined>()

/**
 * Puts a control at the right of the heading of every `SettingsPage` below, before the page's own `actions`: something that
 * applies to the whole page, like which server it shows. `control` is called once per page that draws it.
 */
export function SettingsHeadControl(props: { control: (() => JSX.Element) | undefined; children?: JSX.Element }) {
  // A provider reads its value once; the accessor keeps a control that comes or goes later in step.
  return <HeadControl.Provider value={() => props.control}>{props.children}</HeadControl.Provider>
}

export function SettingsPage(props: SettingsPageProps) {
  const [own, rest] = splitProps(props, ["title", "description", "page", "actions", "embedded", "width", "quiet", "class", "children"])
  const context = useContext(HeadControl)
  // A page inside a dialog or the setup is not the page the control is about.
  const control = () => (own.embedded ? undefined : context?.())

  return (
    <div
      {...rest}
      class={own.class ? `qk-page ${own.class}` : "qk-page"}
      data-page={own.page}
      data-embedded={own.embedded ? "" : undefined}
      data-width={own.width}
      data-quiet={own.quiet}
    >
      <Show when={own.title || control()}>
        {/* "intro": the key the fidelity scripts measure the page heading by, as the Settings pages had it before #51 */}
        <div class="qk-page-head" data-quiet="intro">
          <div class="qk-page-intro">
            <Show when={own.title}>
              <PageTitle>{own.title}</PageTitle>
            </Show>
            <Show when={own.description}>
              <div class="qk-page-description">{own.description}</div>
            </Show>
          </div>
          <Show when={own.actions || control()}>
            <div class="qk-inline" data-gap="2" data-wrap="">
              {control()?.()}
              {own.actions}
            </div>
          </Show>
        </div>
      </Show>
      {own.children}
    </div>
  )
}

export type SectionProps = {
  title?: JSX.Element
  description?: JSX.Element
  /** The control at the right of the heading (a filter, a count). */
  aside?: JSX.Element
  /** The space between the heading and the blocks below it: tight by default, `1` for a list of rows that carry their own
   * padding (records), `3` for a block of fields. */
  gap?: 1 | 3
  quiet?: string
  /** The `data-quiet` key of the heading line (title and aside), for the scripts that measure it. */
  headQuiet?: string
  children?: JSX.Element
} & Omit<JSX.HTMLAttributes<HTMLElement>, "title">

export function Section(props: SectionProps) {
  const [own, rest] = splitProps(props, ["title", "description", "aside", "gap", "quiet", "headQuiet", "class", "children"])

  return (
    <section {...rest} class={own.class ? `qk-section ${own.class}` : "qk-section"} data-gap={own.gap} data-quiet={own.quiet}>
      <Show when={own.title}>
        <div class="qk-section-head" data-quiet={own.headQuiet}>
          <div class="qk-section-title">
            <h2>{own.title}</h2>
            <Show when={own.description}>
              <div>{own.description}</div>
            </Show>
          </div>
          {own.aside}
        </div>
      </Show>
      {own.children}
    </section>
  )
}

export type RowProps = {
  title: JSX.Element
  description?: JSX.Element
  /** The control sits at the right of the label. */
  children?: JSX.Element
  /** Top-align the label and the control (a tall control: a form, a list). */
  top?: boolean
  quiet?: string
} & Omit<JSX.HTMLAttributes<HTMLDivElement>, "title">

/** A setting: the label and its description at the left, the control at the right edge of the column. */
export function Row(props: RowProps) {
  const [own, rest] = splitProps(props, ["title", "description", "children", "top", "quiet", "class"])

  return (
    <div {...rest} class={own.class ? `qk-row ${own.class}` : "qk-row"} data-align={own.top ? "start" : undefined} data-quiet={own.quiet}>
      <div class="qk-row-text">
        <span class="qk-row-title">{own.title}</span>
        <Show when={own.description}>
          <span class="qk-row-description">{own.description}</span>
        </Show>
      </div>
      <Show when={own.children}>
        <div class="qk-row-control">{own.children}</div>
      </Show>
    </div>
  )
}

/** Rows that belong together; `divided` draws a hairline between them. */
export function RowGroup(props: { divided?: boolean; quiet?: string; children?: JSX.Element }) {
  return (
    <div class="qk-row-group" data-divided={props.divided ? "" : undefined} data-quiet={props.quiet}>
      {props.children}
    </div>
  )
}
