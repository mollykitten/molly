import { For, Show } from "solid-js"
import type { QuietWrapUpModel } from "../session/model"
import { ActionCard, Button, Text } from "@opencode/quiet-kit"

/**
 * The next-step box under the last message: a short recap and, when the decision is the person's, one question with one or
 * two buttons. A button is an app action (Commit, Create PR, Merge, Fix CI...) or a reply that goes back to the agent as the
 * person's own message. The first button is the agent's recommendation and is the filled one.
 */
export function QuietWrapUp(props: { model: QuietWrapUpModel }) {
  return (
    <ActionCard
      as="section"
      tone="card"
      quiet="wrapup"
      label={props.model.label}
      actions={
        props.model.buttons.length > 0 ? (
          <For each={props.model.buttons}>
            {(button, index) => (
              <Button
                size="lg"
                variant={index() === 0 ? "primary" : "secondary"}
                quiet={button.action ? `wrapup-${button.action}` : "wrapup-reply"}
                onClick={() => button.onSelect?.()}
              >
                {button.label}
              </Button>
            )}
          </For>
        ) : undefined
      }
    >
      <Text as="p" quiet="wrapupRecap">
        {props.model.recap}
      </Text>
      <Show when={props.model.ask}>
        {(ask) => (
          <Text as="p" size="heading" tone="strong" quiet="wrapupAsk">
            {ask()}
          </Text>
        )}
      </Show>
    </ActionCard>
  )
}
