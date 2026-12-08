import { createSignal, For, Show, type Accessor } from "solid-js"
import { Team } from "@molly/plugin-team/rpc"
import { createLatest, usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import { formatCost, formatTokens, planSpend } from "./format"
import RoutingView from "./routing"
import type definition from "./index"

type Context = ReturnType<typeof usePlugin<typeof definition>>

/** A role's state as text next to its circle: a state is never a chip. */
function State(props: { ctx: Context; state: Team.RoleState; label?: string }) {
  return (
    <span class="inline-flex min-w-0 items-center gap-1.5 text-v2-text-text-muted">
      <props.ctx.ui.Icon name={props.ctx.icons[props.state]} size="small" />
      <span class="truncate">{props.label ?? props.ctx.t(`state.${props.state}`)}</span>
    </span>
  )
}

/** Where a role's model comes from, in words: the session's, a built-in default, or the user's config. */
function modelLabel(ctx: Context, role: Team.Role) {
  return role.model ?? ctx.t(`model.${role.modelSource}`)
}

/** A spend in money, or, on a plan with no per-token price, in tokens with the plan's label. */
function spendText(ctx: Context, spend: { cost: number; plan?: boolean; tokens: Team.Tokens }) {
  if (!spend.plan) return formatCost(spend.cost)

  return planSpend(spend.cost, spend.tokens.total, {
    plan: ctx.t("spend.plan"),
    tokens: (count) => ctx.t("spend.tokens", { tokens: count }),
  })
}

function Runs(props: { ctx: Context; runs: readonly Team.Run[] }) {
  return (
    <ul class="mt-1 flex flex-col gap-1 pl-5">
      <For each={props.runs}>
        {(run) => (
          <li class="flex min-w-0 items-baseline justify-between gap-3 text-v2-text-text-faint">
            <span class="min-w-0 truncate">
              {run.title}
              <Show when={run.verdict}>
                {(verdict) => (
                  <span>
                    {" · "}
                    {props.ctx.t(`verdict.${verdict()}`)}
                    <Show when={run.note}>{`: ${run.note}`}</Show>
                  </span>
                )}
              </Show>
            </span>
            <span class="shrink-0 tabular-nums">{spendText(props.ctx, run)}</span>
          </li>
        )}
      </For>
    </ul>
  )
}

function Row(props: { ctx: Context; role: Team.Role }) {
  return (
    <li class="border-b border-v2-border-border-muted py-2.5 last:border-b-0">
      <div class="flex min-w-0 items-baseline justify-between gap-3">
        <span class="min-w-0 truncate font-[530] text-v2-text-text-base">
          {props.role.name}
          <Show when={props.role.readOnly}>
            <span class="font-[440] text-v2-text-text-faint">{` · ${props.ctx.t("readonly")}`}</span>
          </Show>
        </span>
        {/* Between turns the brain waits for the user: it is ready, not uncalled. */}
        <State
          ctx={props.ctx}
          state={props.role.state}
          label={props.role.kind === "brain" && props.role.state === "idle" ? props.ctx.t("state.ready") : undefined}
        />
      </div>
      {/* Wraps rather than cutting the model short: a spend in tokens on a plan reads longer than one in money. */}
      <div class="mt-0.5 flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-v2-text-text-faint">
        <span class="min-w-0 max-w-full truncate">
          {modelLabel(props.ctx, props.role)}
          <Show when={props.role.profile}>
            {(name) => ` · ${props.ctx.t("profile.name", { name: name() })}`}
          </Show>
        </span>
        <span class="ml-auto shrink-0 tabular-nums">
          <Show when={props.role.runs > 0}>{`${props.ctx.plural("runs", props.role.runs)} · `}</Show>
          {spendText(props.ctx, props.role)}
        </span>
      </div>
      <Show when={props.role.children.length > 0}>
        <Runs ctx={props.ctx} runs={props.role.children} />
      </Show>
    </li>
  )
}

function Section(props: { title: string; children: import("solid-js").JSX.Element }) {
  return (
    <section class="px-4 pt-4">
      <h3 class="pb-1 text-[12px] font-[530] text-v2-text-text-muted">{props.title}</h3>
      {props.children}
    </section>
  )
}

/**
 * The Team section: the brain, each role with its model, state and spend, the advisor, and the session total. It holds
 * no state of its own; the server's team plugin builds all of it.
 */
export default function TeamView(props: { session: MountedSession; changes: Accessor<number> }) {
  const ctx = usePlugin<typeof definition>()
  const [retries, setRetries] = createSignal(0)

  // Asks the server again for another session, after a reported change, or on retry.
  const state = createLatest(
    () => ({
      server: props.session.server,
      directory: props.session.directory,
      sessionID: props.session.id,
      changes: props.changes(),
      retries: retries(),
    }),
    (key, signal) =>
      key.server.client.rpc(Team.Definition).state({ sessionID: key.sessionID }, { location: { directory: key.directory }, signal }),
  )

  return (
    <div class="flex h-full min-h-0 flex-col overflow-y-auto bg-v2-background-bg-base text-[13px] font-[440]" data-component="team-panel">
      <Show
        when={state.latest}
        fallback={
          <div class="flex size-full flex-col items-center justify-center gap-2 p-6 text-center">
            <Show when={state.error} fallback={<p class="text-v2-text-text-muted">{ctx.t("loading.title")}</p>}>
              <h2 class="font-[530] text-v2-text-text-base">{ctx.t("error.title")}</h2>
              <p class="max-w-[300px] text-v2-text-text-muted">{ctx.t("error.description")}</p>
              <Button size="small" variant="neutral" class="mt-3" onClick={() => setRetries((count) => count + 1)}>
                {ctx.t("error.retry")}
              </Button>
            </Show>
          </div>
        }
      >
        {(current) => {
          const brain = () => current().roles.find((role) => role.kind === "brain")
          const roles = () => current().roles.filter((role) => role.kind === "role")
          const advisor = () => current().roles.find((role) => role.kind === "advisor")
          const nobody = () => current().roles.every((role) => role.kind === "brain" || role.runs === 0)

          return (
            <>
              <Show when={brain()}>
                {(role) => (
                  <Section title={ctx.t("brain.label")}>
                    <ul>
                      <Row ctx={ctx} role={role()} />
                    </ul>
                  </Section>
                )}
              </Show>
              <Section title={ctx.t("roles.label")}>
                <ul>
                  <For each={roles()}>{(role) => <Row ctx={ctx} role={role} />}</For>
                </ul>
              </Section>
              <Show when={advisor()}>
                {(role) => (
                  <Section title={ctx.t("advisor.label")}>
                    <div class="border-b border-v2-border-border-muted py-2.5">
                      <div class="flex min-w-0 items-baseline justify-between gap-3">
                        <span class="min-w-0 truncate font-[530] text-v2-text-text-base">{role().name}</span>
                        {/* No control: the advisor answers the brain only. */}
                        <State
                          ctx={ctx}
                          state={role().state}
                          label={
                            !role().available
                              ? ctx.t("advisor.unavailable")
                              : current().advisor.state === "running"
                              ? ctx.t("advisor.running")
                              : current().advisor.calls > 0 && current().advisor.state === "done"
                                ? ctx.plural("advisor.answered", current().advisor.calls)
                                : undefined
                          }
                        />
                      </div>
                      <div class="mt-0.5 flex min-w-0 items-baseline justify-between gap-3 text-v2-text-text-faint">
                        <span class="min-w-0 truncate">{modelLabel(ctx, role())}</span>
                        <span class="shrink-0 tabular-nums">
                          {spendText(ctx, { ...current().advisor, plan: role().plan })}
                        </span>
                      </div>
                    </div>
                  </Section>
                )}
              </Show>
              <RoutingView session={props.session} changes={props.changes} />
              <Show when={nobody()}>
                <p class="px-4 pt-4 text-v2-text-text-faint">{ctx.t("empty.hint")}</p>
              </Show>
              <footer class="mt-auto flex items-baseline justify-between gap-3 border-t border-v2-border-border-muted px-4 py-3 text-v2-text-text-muted">
                <span>{ctx.t("spend.label")}</span>
                <span class="tabular-nums">
                  <Show
                    when={current().total.plan}
                    fallback={`${formatCost(current().total.cost)} · ${ctx.t("spend.tokens", { tokens: formatTokens(current().total.tokens.total) })}`}
                  >
                    {spendText(ctx, current().total)}
                  </Show>
                </span>
              </footer>
            </>
          )
        }}
      </Show>
    </div>
  )
}
