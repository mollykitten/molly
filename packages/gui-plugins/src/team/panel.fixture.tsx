import { createSignal } from "solid-js"
import { render } from "solid-js/web"
import type { Team } from "@molly/plugin-team/rpc"
import { PluginContext } from "@opencode/plugin/gui/host"
import type { Context, MountedSession } from "@opencode/plugin/gui"
import en from "./i18n/en"
import ru from "./i18n/ru"
import done from "./icons/done.svg?raw"
import failed from "./icons/failed.svg?raw"
import idle from "./icons/idle.svg?raw"
import running from "./icons/running.svg?raw"
import TeamView from "./panel"

const icons = { idle, running, done, failed }

const tokens = (total: number): Team.Tokens => ({ input: total, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total })

const run = (sessionID: string, title: string, model: string, input: { cost: number; plan: boolean; total: number }): Team.Run => ({
  sessionID,
  title,
  state: "done",
  model,
  verdict: "done",
  note: "",
  cost: input.cost,
  plan: input.plan,
  tokens: tokens(input.total),
  updated: 1,
})

const role = (
  input: Pick<Team.Role, "id" | "name" | "kind" | "model" | "state" | "cost" | "plan" | "children"> & { total: number },
): Team.Role => ({
  id: input.id,
  name: input.name,
  description: "",
  kind: input.kind,
  readOnly: false,
  model: input.model,
  modelSource: input.model === null ? "inherited" : "config",
  available: true,
  state: input.state,
  runs: input.children.length,
  cost: input.cost,
  plan: input.plan,
  tokens: tokens(input.total),
  children: input.children,
})

const scoutRuns = [
  run("ses_s1", "Find the cache key", "claude-agent/haiku", { cost: 0, plan: true, total: 48_200 }),
  run("ses_s2", "Where prices are read", "claude-agent/haiku", { cost: 0, plan: true, total: 31_900 }),
]

const advisorRuns = [
  run("ses_a1", "Queue or retry", "openrouter/moonshotai/kimi-k3.1-pro", { cost: 0.42, plan: false, total: 12_400 }),
]

/** A brain idle between turns on a Claude plan, a scout on the plan, a paid advisor: the mixed total. */
const STATE: Team.State = {
  sessionID: "ses_brain",
  agent: "molly",
  roles: [
    role({ id: "molly", name: "Molly", kind: "brain", model: "claude-agent/opus", state: "idle", cost: 0, plan: true, total: 1_840_000, children: [] }),
    role({ id: "scout", name: "Scout", kind: "role", model: "claude-agent/haiku", state: "done", cost: 0, plan: true, total: 80_100, children: scoutRuns }),
    role({ id: "implementer", name: "Implementer", kind: "role", model: "claude-agent/sonnet", state: "idle", cost: 0, plan: true, total: 0, children: [] }),
    role({ id: "verifier", name: "Verifier", kind: "role", model: "local/qwen", state: "idle", cost: 0, plan: false, total: 0, children: [] }),
    role({
      id: "advisor",
      name: "Advisor",
      kind: "advisor",
      model: "openrouter/moonshotai/kimi-k3.1-pro",
      state: "done",
      cost: 0.42,
      plan: false,
      total: 12_400,
      children: advisorRuns,
    }),
  ],
  advisor: { calls: 1, state: "done", cost: 0.42, tokens: tokens(12_400), runs: advisorRuns },
  total: { cost: 0.42, plan: true, tokens: tokens(1_932_500) },
}

/**
 * The Team panel with a canned `molly.team` answer and no Routing section, to look at its rows apart from a server.
 * Each call renders a 360px panel at the given offset in the given locale.
 */
export function mountTeam(input: { locale: "en" | "ru"; left: number }) {
  const host = document.createElement("div")
  host.dataset.testid = `team-fixture-${input.locale}`
  host.style.cssText = `position: fixed; top: 20px; left: ${input.left}px; width: 360px; height: 640px; z-index: 1000`
  document.body.append(host)

  const words: Record<string, string> = input.locale === "ru" ? ru : en

  const t = (key: string, params: Record<string, string | number> = {}) =>
    (words[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name] ?? ""))

  const ctx = {
    t,
    plural: (key: string, count: number) => t(`${key}.${count === 1 ? "one" : "other"}`, { count }),
    icons: { idle: "idle", running: "running", done: "done", failed: "failed" },
    ui: {
      Icon: (props: { name: keyof typeof icons }) => <span class="inline-flex size-4" innerHTML={icons[props.name]} />,
    },
  }

  const client = {
    rpc: (definition: { id: string }) => ({
      state: () => (definition.id === "molly.team" ? Promise.resolve(STATE) : Promise.reject(new Error("no routing"))),
    }),
  }

  const session = { id: "ses_brain", directory: "/fixture", server: { client } }
  const [changes] = createSignal(0)

  return render(
    () => (
      // SAFETY: the panel reads only t, plural, icons and ui.Icon from the context, and only id, directory and
      // server.client.rpc(...).state from the session; the fixture supplies exactly those.
      // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- see SAFETY above
      <PluginContext.Provider value={ctx as unknown as Context}>
        {/* oxlint-disable-next-line anti-slop/no-chained-type-assertions -- see SAFETY above */}
        <TeamView session={session as unknown as MountedSession} changes={changes} />
      </PluginContext.Provider>
    ),
    host,
  )
}