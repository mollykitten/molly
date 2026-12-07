import { For, Show, onMount, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { startupMark } from "@/runtime/startup-mark"
import { Button, Mascot } from "@molly/quiet-kit"
import "@/quiet/composer.css"
import "./home.css"

export type QuietQuickAction = { key: string; label: string; onSelect?: () => void }

/**
 * The home screen of the mockups (03): Molly, the question, the composer, quick actions and a mono status line. These
 * are the direct children of the shell's `<main>`, which centers them. The composer comes in as an element, so the real
 * composer and a fixture one sit in the same card.
 */
export function QuietHome(props: {
  /** A card between the question and the composer (nothing connected). */
  notice?: JSX.Element
  composer: JSX.Element
  quickActions: readonly QuietQuickAction[]
  status: readonly string[]
}) {
  const language = useLanguage()
  const title = () => language.t("new-session.hero.title")
  const split = () => title().match(/^(.*?)(\S+)$/s) ?? [title(), "", ""]
  let card!: HTMLDivElement

  // The composer is upstream's; tag the parts the fidelity suite measures instead of editing it.
  onMount(() => {
    startupMark("home")
    card.querySelector('[data-component="composer-scroll"]')?.setAttribute("data-quiet", "textarea")
    card.querySelector('[data-action="composer-submit"]')?.setAttribute("data-quiet", "send")
  })

  return (
    <div class="q-home">
      <Mascot />
      <h1 class="q-hero" data-quiet="heading">
        {split()[1]}
        <span>{split()[2]}</span>
      </h1>
      {props.notice}
      <div class="q-home-composer" data-quiet="composer" ref={card}>
        {props.composer}
      </div>
      <Show when={props.quickActions.length > 0}>
        <div class="q-quick" data-quiet="quickActions">
          <For each={props.quickActions}>
            {(action) => (
              <Button rounding="pill" size="lg" onClick={() => action.onSelect?.()}>
                {action.label}
              </Button>
            )}
          </For>
        </div>
      </Show>
      <Show when={props.status.length > 0}>
        <div class="q-status-line" data-quiet="statusLine">
          {props.status.join(" · ")}
        </div>
      </Show>
    </div>
  )
}
