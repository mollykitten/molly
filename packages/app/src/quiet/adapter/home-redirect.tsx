import { createEffect, createSignal, onCleanup, onMount, Show, untrack, type JSX } from "solid-js"
import { createNewDraft } from "./nav"

// How long the projects get to load before a first start (no project at all) shows upstream's home instead.
const WAIT_MS = 2500

/**
 * The Quiet shell has no separate home page: its start screen is a new session. Opens a draft in the last project as
 * soon as one is known; with no project (a first start) it shows `fallback`, upstream's home, which has the project
 * onboarding.
 */
export function QuietHomeRedirect(props: { fallback: JSX.Element }) {
  const newDraft = createNewDraft()
  const [state, setState] = createSignal<"waiting" | "opened" | "empty">("waiting")

  createEffect(() => {
    if (state() !== "waiting") return
    const found = newDraft.target()

    if (!found) return
    untrack(() => newDraft.open(found, true))
    setState("opened")
  })

  onMount(() => {
    const timer = setTimeout(() => setState((current) => (current === "waiting" ? "empty" : current)), WAIT_MS)
    onCleanup(() => clearTimeout(timer))
  })

  return <Show when={state() === "empty"}>{props.fallback}</Show>
}
