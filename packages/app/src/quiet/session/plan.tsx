import { For, Match, Show, Switch } from "solid-js"
import { ChevronDownIcon, ChevronRightIcon, CircleCheckIcon, CircleDotIcon, CircleIcon, CircleMinusIcon } from "../shell/icons"
import type { QuietPlanModel, QuietPlanStatus } from "./model"
import "./plan.css"

function StatusIcon(props: { status: QuietPlanStatus; label?: string }) {
  return (
    <span class="q-plan-icon" data-status={props.status} role={props.label ? "img" : undefined} aria-label={props.label}>
      <Switch fallback={<CircleIcon size={14} />}>
        <Match when={props.status === "completed"}>
          <CircleCheckIcon size={14} />
        </Match>
        <Match when={props.status === "in_progress"}>
          <CircleDotIcon size={14} />
        </Match>
        <Match when={props.status === "skipped"}>
          <CircleMinusIcon size={14} />
        </Match>
      </Switch>
    </span>
  )
}

/**
 * The plan under the last message. One line while closed (the step in progress and "3 of 6"); a click opens every step.
 * It is one block that changes in place: the agent's edits move the icons, they do not add rows to the conversation.
 */
export function QuietPlan(props: { model: QuietPlanModel }) {
  const m = () => props.model

  return (
    <section class="q-plan" data-quiet="plan" data-open={m().open ? "" : undefined} aria-label={m().title}>
      <button
        type="button"
        class="q-plan-head"
        data-quiet="planToggle"
        aria-expanded={m().open}
        onClick={() => m().onToggle?.()}
      >
        <Show when={!m().open} fallback={<span class="q-plan-title">{m().title}</span>}>
          <StatusIcon status={m().current.status} />
          <span class="q-plan-current q-ellipsis">{m().current.text}</span>
        </Show>
        <span class="q-plan-count" data-quiet="planCount">
          {m().count}
        </span>
        <span class="q-plan-chevron">
          <Show when={m().open} fallback={<ChevronRightIcon size={14} />}>
            <ChevronDownIcon size={14} />
          </Show>
        </span>
      </button>
      <Show when={m().open}>
        <ol class="q-plan-steps" data-quiet="planSteps">
          <For each={m().steps}>
            {(step) => (
              <li class="q-plan-step" data-status={step.status}>
                <StatusIcon status={step.status} label={step.statusLabel} />
                <span class="q-plan-text">{step.text}</span>
                <Show when={step.child}>
                  {(child) => (
                    <span class="q-plan-child" role="img" aria-label={child().label} title={child().label}>
                      <span class="q-plan-dot" data-status={child().status} />
                    </span>
                  )}
                </Show>
              </li>
            )}
          </For>
        </ol>
      </Show>
    </section>
  )
}
