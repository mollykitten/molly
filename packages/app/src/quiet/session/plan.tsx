import { Show } from "solid-js"
import type { QuietPlanModel } from "./model"
import { Card, Collapsible, Inline, ProgressCount, ProgressIcon, ProgressList, StatusDot, Text } from "@opencode/quiet-kit"
import type { ProgressItem } from "@opencode/quiet-kit"

/**
 * The plan under the last message. One line while closed (the step in progress and "3 of 6"); a click opens every step.
 * It is one block that changes in place: the agent's edits move the icons, they do not add rows to the conversation.
 */
export function QuietPlan(props: { model: QuietPlanModel }) {
  const m = () => props.model

  const items = (): ProgressItem[] =>
    m().steps.map((step) => ({
      text: step.text,
      status: step.status,
      label: step.statusLabel,
      trailing: step.child ? <StatusDot tone={step.child.status} label={step.child.label} title={step.child.label} /> : undefined,
    }))

  return (
    <Card as="section" tone="panel" radius="xl" padding="none" quiet="plan" aria-label={m().title}>
      <Collapsible
        variant="row"
        open={m().open}
        onToggle={() => m().onToggle?.()}
        triggerQuiet="planToggle"
        label={
          <Show when={!m().open} fallback={<Text tone="strong">{m().title}</Text>}>
            <Inline gap={2}>
              <ProgressIcon status={m().current.status} />
              <Text clip tone="strong">
                {m().current.text}
              </Text>
            </Inline>
          </Show>
        }
        trailing={<ProgressCount quiet="planCount">{m().count}</ProgressCount>}
      >
        <ProgressList items={items()} quiet="planSteps" />
      </Collapsible>
    </Card>
  )
}
