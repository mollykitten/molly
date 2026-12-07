import { type JSX } from "solid-js"
import { useTheme } from "@opencode/ui/theme/context"
import { HeroNotice, type HeroAction } from "@opencode/quiet-kit"
import "../shell/tokens.css"
import "./notice.css"

export type QuietNoticeAction = HeroAction

/**
 * A state that is not a screen of its own: something went wrong, or nothing is set up yet. It says in one plain
 * sentence what happened and offers the next step, as text and hairlines on the Quiet background. Molly sits still;
 * she never reacts to the news. It fills whatever it is placed in. Built from the kit's `HeroNotice`, which owns the
 * cat, the title, the pill actions, the footnote and the report.
 */
export function QuietNotice(props: {
  title: string
  body: string
  actions: readonly QuietNoticeAction[]
  /** Hides the cat, for places that are already short. */
  plain?: boolean
  /** The cat at full size, for a front door rather than a problem. */
  large?: boolean
  /** Something went wrong (announced to assistive technology) or just needs doing (not). */
  tone?: "problem" | "info"
  /** A form or any content between the sentence and the actions. */
  children?: JSX.Element
  /** A muted mono line under the actions: which server, which version. */
  footnote?: string
  /** A report the user can open before they copy it. */
  details?: { label: string; text: string; note?: string }
  /** What the fidelity suite and the tests call this state. */
  state?: string
}) {
  return <HeroNotice {...props} />
}

/**
 * The notice with the Quiet background of its own, for places outside the shell (a crash takes the shell with it, the
 * server may not be there to build one). The empty strip on top moves the window.
 */
export function QuietNoticeScreen(props: { children: JSX.Element }) {
  const theme = useTheme()

  return (
    <div class="q-root q-notice-screen" data-th={theme.mode()} data-quiet="root" data-screen="notice">
      <div class="q-notice-drag" data-tauri-drag-region />
      <main class="q-notice-main" data-quiet="main">
        {props.children}
      </main>
    </div>
  )
}
