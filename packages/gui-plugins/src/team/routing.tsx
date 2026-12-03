import { For, Show, type Accessor } from "solid-js"
import { Routing } from "@opencode/plugin-team/routing/rpc"
import { createLatest, usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { capLine, decisionLine } from "./format"
import type definition from "./index"

/** The newest decisions the section lists; older ones stay in the server's record. */
const SHOWN = 8

/**
 * The Routing and Spend parts of the Team section: which model each routine request goes to, when the stronger model is
 * offered, every decision the rules made in this session (none is silent), and where the spend caps stand. Plain text and
 * hairlines like the rest of the section. It reads the server's `molly.routing` RPC and holds no state of its own.
 */
export default function RoutingView(props: { session: MountedSession; changes: Accessor<number> }) {
  const ctx = usePlugin<typeof definition>()

  const state = createLatest(
    () => (props.session.id ? { session: props.session, changes: props.changes() } : undefined),
    (key, signal) =>
      key.session.server.client
        .rpc(Routing.Definition)
        .state({ sessionID: key.session.id! }, { location: { directory: key.session.directory }, signal })
        .catch(() => undefined),
  )

  const ruleText = (rule: Routing.State["rules"][number]) => {
    if (rule.state === "unset") return ctx.t("routing.unset")

    return rule.state === "off" ? ctx.t("routing.off") : rule.model
  }

  return (
    <Show when={state.latest?.configured ? state.latest : undefined}>
      {(current) => (
        <>
          <section class="px-4 pt-4" data-component="routing-rules">
            <h3 class="pb-1 text-[12px] font-[530] text-v2-text-text-muted">{ctx.t("routing.label")}</h3>
            <ul>
              <For each={current().rules}>
                {(rule) => (
                  <li class="flex min-w-0 items-baseline justify-between gap-3 border-b border-v2-border-border-muted py-2 last:border-b-0">
                    <span class="shrink-0 text-v2-text-text-base">{ctx.t(`routing.kind.${rule.kind}`)}</span>
                    <span class="min-w-0 truncate text-v2-text-text-faint">
                      {ruleText(rule)}
                    </span>
                  </li>
                )}
              </For>
              <li class="flex min-w-0 items-baseline justify-between gap-3 py-2">
                <span class="shrink-0 text-v2-text-text-base">{ctx.t("routing.escalation")}</span>
                <span class="min-w-0 truncate text-v2-text-text-faint">
                  {current().escalation.model
                    ? ctx.t(current().escalation.auto ? "routing.escalation.auto" : "routing.escalation.ask", {
                        model: current().escalation.model!,
                        count: current().escalation.judgeFailures,
                      })
                    : ctx.t("routing.unset")}
                </span>
              </li>
            </ul>
            <Show when={current().decisions.length > 0}>
              <ul class="mt-1 flex flex-col gap-1 border-t border-v2-border-border-muted pt-2">
                <For each={current().decisions.slice(-SHOWN)}>
                  {(decision) => <li class="min-w-0 truncate text-v2-text-text-faint">{decisionLine(decision)}</li>}
                </For>
              </ul>
            </Show>
            <Show when={current().warnings.length > 0}>
              <p class="mt-2 text-v2-text-text-faint" data-tone="warn">
                {current().warnings[0]}
              </p>
            </Show>
          </section>
          <Show when={current().caps.length > 0}>
            <section class="px-4 pt-4" data-component="routing-caps">
              <h3 class="pb-1 text-[12px] font-[530] text-v2-text-text-muted">{ctx.t("caps.label")}</h3>
              <ul>
                <For each={current().caps}>
                  {(cap) => (
                    <li class="flex min-w-0 items-baseline justify-between gap-3 border-b border-v2-border-border-muted py-2 last:border-b-0">
                      <span class="shrink-0 text-v2-text-text-base">{ctx.t(`caps.scope.${cap.scope}`)}</span>
                      <span
                        class="min-w-0 truncate tabular-nums text-v2-text-text-faint"
                        style={cap.level === "ok" ? undefined : { color: "var(--v2-quiet-warn, var(--v2-state-fg-warning))" }}
                      >
                        {capLine(cap)}
                        <Show when={cap.level !== "ok"}>{` · ${ctx.t(`caps.level.${cap.level}`)}`}</Show>
                      </span>
                    </li>
                  )}
                </For>
              </ul>
              <Show when={current().backgroundToday > 0}>
                <p class="mt-1 text-v2-text-text-faint">
                  {ctx.t("caps.background", { cost: capLine({ spent: current().backgroundToday, limit: 0 }, true) })}
                </p>
              </Show>
            </section>
          </Show>
        </>
      )}
    </Show>
  )
}
