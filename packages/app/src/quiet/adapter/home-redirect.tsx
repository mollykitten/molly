import { createEffect, createSignal, onCleanup, onMount, Show, untrack, type JSX } from "solid-js"
import { createNewDraft } from "./nav"

// How long the projects get to load before a first start (no project at all) shows the first-run screen.
const WAIT_MS = 2500

/**
 * The Quiet shell has no separate home page: its start screen is a new session. Opens a draft in the last project as
 * soon as one is known, also when one turns up while `fallback` shows; with no project (a first start) it shows
 * `fallback`, the first-run screen.
 */
export function QuietHomeRedirect(props: { fallback: JSX.Element }) {
  const newDraft = createNewDraft()
  const [state, setState] = createSignal<"waiting" | "opened" | "empty">("waiting")
  // Until the time is up, a last place on a server still loading its projects is waited for instead of falling back.
  const [patient, setPatient] = createSignal(true)

  createEffect(() => {
    if (state() === "opened") return
    const found = newDraft.target(undefined, { patient: patient() })

    if (!found || found === "wait") return
    untrack(() => newDraft.open(found.place, true, found.fallback))
    setState("opened")
  })

  onMount(() => {
    const timer = setTimeout(() => {
      // The effect above runs again without waiting; with nothing to open the first-run screen shows.
      setPatient(false)
      setState((current) => (current === "waiting" ? "empty" : current))
    }, WAIT_MS)

    onCleanup(() => clearTimeout(timer))
  })

  return <Show when={state() === "empty"}>{props.fallback}</Show>
}
