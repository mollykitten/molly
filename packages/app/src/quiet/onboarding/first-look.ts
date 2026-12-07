import { createEffect, onCleanup, untrack, type Accessor } from "solid-js"
import type { OnboardingState } from "../claude-import/client"
import { hasBeenUsed } from "./view"

/** What the window's first look at the server's answer decides: the setup, the card that offers the import, or nothing. */
export type FirstLook = "setup" | "card" | "none"

/**
 * The first look of a window at the setup. A server that says it is done shows nothing. A server that has sessions says
 * this Molly has been used, and its person gets the card with the one new thing (bringing their Claude Code setup over)
 * instead of the setup. Everything else is someone who has just installed it: the setup, whose last step is that import.
 *
 * What the window did itself since it started does not count. On a first start the desktop app creates and opens a default
 * project at once, so "the window has a project" was true for a person who had never used Molly, and the card took the
 * setup's place.
 */
export function firstLookOf(answer: OnboardingState): FirstLook {
  if (answer.done) return "none"

  return hasBeenUsed({ existing: answer.existing }) ? "card" : "setup"
}

/**
 * Asks the server once for the first look, as soon as a server context exists, and hands the answer to `decide`. Nothing
 * else is waited for, so the look cannot depend on which of the window's parts is ready first (the settings context, the
 * layout): the answer comes from the server alone. A context that is replaced while the ask is under way takes over the
 * look, and the answer of the earlier one is dropped; once an answer decided, a later context asks nothing. The ask
 * stops with the owner.
 */
export function createFirstLook<Client>(input: {
  readonly client: Accessor<Client | undefined>
  /** Asks until the server answers (it may take a while on a first start); rejects when `signal` aborts or the wait ends. */
  readonly ask: (client: Client, signal: AbortSignal) => Promise<OnboardingState>
  readonly decide: (look: FirstLook, client: Client, answer: OnboardingState) => void
}) {
  let decided = false
  let asked: Client | undefined
  let pending: AbortController | undefined

  onCleanup(() => pending?.abort())

  createEffect(() => {
    const found = input.client()

    if (!found || decided || asked === found) return

    asked = found
    pending?.abort()

    const controller = new AbortController()
    pending = controller

    void untrack(() => input.ask(found, controller.signal)).then(
      (answer) => {
        // Another context took over while this one was asking, or an earlier answer already decided.
        if (decided || asked !== found) return

        decided = true
        input.decide(firstLookOf(answer), found, answer)
      },
      () => undefined,
    )
  })

  return { decided: () => decided }
}
