import { For, Show } from "solid-js"
import type { QuietWrapUpModel } from "../session/model"
import "./git.css"

/**
 * The next-step box under the last message: a short recap and, when the decision is the person's, one question with one or
 * two buttons. A button is an app action (Commit, Create PR, Merge, Fix CI...) or a reply that goes back to the agent as the
 * person's own message. The first button is the agent's recommendation and is the filled one.
 */
export function QuietWrapUp(props: { model: QuietWrapUpModel }) {
  return (
    <section class="q-wrapup" data-quiet="wrapup" aria-label={props.model.label}>
      <p class="q-wrapup-recap" data-quiet="wrapupRecap">
        {props.model.recap}
      </p>
      <Show when={props.model.ask}>
        {(ask) => (
          <p class="q-wrapup-ask" data-quiet="wrapupAsk">
            {ask()}
          </p>
        )}
      </Show>
      <Show when={props.model.buttons.length > 0}>
        <div class="q-wrapup-actions">
          <For each={props.model.buttons}>
            {(button, index) => (
              <button
                type="button"
                class="q-btn"
                classList={{ "q-btn--primary": index() === 0, "q-btn--outline": index() !== 0 }}
                data-quiet={button.action ? `wrapup-${button.action}` : "wrapup-reply"}
                onClick={() => button.onSelect?.()}
              >
                {button.label}
              </button>
            )}
          </For>
        </div>
      </Show>
    </section>
  )
}
