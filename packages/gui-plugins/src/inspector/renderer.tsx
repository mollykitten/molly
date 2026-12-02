import { createMemo, createSignal, onCleanup, Show } from "solid-js"
import { debounce } from "@solid-primitives/scheduled"
import { Sandbox } from "@opencode/plugin-molly-sandbox/rpc"
import { Team } from "@opencode/plugin-team/rpc"
import { Command, createKeyed, createLatest, Panel, Slot, Style, type MountedSession, type Plugin } from "@opencode/plugin/gui"
import { Changes } from "@opencode/plugin/gui/review"
import styles from "./inspector.css?inline"
import { sampleChrome } from "./mock"
import type { SessionChrome, TeamRow } from "./model"
import { teamRows } from "./team"
import { HeaderStatus, InspectorView } from "./view"
import type definition from "./index"

/** Folds a burst of team events into one re-read. */
const REFRESH_MS = 250

/** How often the header asks the sandbox plugin again: its mode lives in a file the plugin re-reads on every command. */
const SANDBOX_POLL_MS = 15_000

/** The Team tab of the team plugin: the Details link of the section opens it. */
const TEAM_TAB = "team:main"

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const changes = ctx.use(Changes)

  // The team plugin reports when a role starts, ends or spends; the section re-reads for the session on screen.
  const [teamChanges, setTeamChanges] = createSignal(0)
  const refresh = debounce(() => setTeamChanges((count) => count + 1), REFRESH_MS)
  onCleanup(() => refresh.clear())

  createKeyed(
    () => ctx.sessions.current()?.server,
    (server) => {
      const stop = server.client.rpc(Team.Definition).events.on("changed", (event) => {
        if (event.data.sessionID === ctx.sessions.current()?.id) refresh()
      })

      onCleanup(stop)
    },
  )

  /** The real Team data of a session, read from the team plugin's RPC; empty while loading or when it fails. */
  const useTeam = (session: () => MountedSession) => {
    const state = createLatest(
      () => ({ server: session().server, directory: session().directory, sessionID: session().id, changes: teamChanges() }),
      (key, signal) =>
        key.server.client.rpc(Team.Definition).state({ sessionID: key.sessionID }, { location: { directory: key.directory }, signal }),
    )

    return createMemo(() => {
      const latest = state.latest

      return latest ? teamRows(latest) : []
    })
  }

  ctx.add(Style, styles)

  const review = createMemo(() => {
    const live = changes()

    return live.status === "active" ? live.value : undefined
  })

  // The sample state is for development builds only, behind a stored switch.
  const mock = () => import.meta.env.DEV && ctx.stores.dev.value.mock

  // The sample state is for development builds; everything else comes from the real backends. What has no backend
  // yet (the judge, the sandbox, the plan, the context meter) stays absent and its section is left out.
  const chrome = (team: readonly TeamRow[]): SessionChrome => (mock() ? sampleChrome : team.length > 0 ? { team } : {})

  // A component of its own, so the reads below have a stable owner for as long as the panel shows the session.
  const Live = (props: { session: MountedSession }) => {
    const team = useTeam(() => props.session)

    return (
      <InspectorView
        t={ctx.t}
        demo={mock()}
        changes={review()?.diffs(props.session) ?? []}
        chrome={chrome(team())}
        onFullDiff={() => review()?.open(props.session)}
        onTeamDetails={() => ctx.layout.open(TEAM_TAB, props.session, { tab: "select" })}
      />
    )
  }

  ctx.add(Command, () => ({
    id: "mock",
    title: ctx.t("command.mock"),
    description: ctx.t("command.mock.description"),
    enabled: import.meta.env.DEV,
    run: () => ctx.stores.dev.update((draft) => void (draft.mock = !draft.mock)),
  }))

  // The sandbox plugin's resolved mode for this session's agent. Absent while loading, or when the plugin is not loaded.
  const Header = (props: { session: MountedSession }) => {
    const [tick, setTick] = createSignal(0)
    const timer = setInterval(() => setTick((count) => count + 1), SANDBOX_POLL_MS)
    onCleanup(() => clearInterval(timer))

    const sandbox = createLatest(
      () => ({ server: props.session.server, directory: props.session.directory, sessionID: props.session.id, tick: tick() }),
      (key, signal) =>
        key.server.client.rpc(Sandbox.Definition).status({ sessionID: key.sessionID }, { location: { directory: key.directory }, signal }),
    )

    const header = createMemo(
      (): SessionChrome => {
        if (mock()) return sampleChrome

        const latest = sandbox.latest

        return latest ? { sandbox: latest.mode === "off" ? "off" : "on" } : {}
      },
    )

    return (
      <Show when={header().sandbox || header().checks}>
        <HeaderStatus t={ctx.t} chrome={header()} />
      </Show>
    )
  }

  ctx.add(Slot, {
    at: "session.header",
    order: 30,
    render: (input) => <Header session={input.session} />,
  })

  const panel: Panel = {
    id: "main",
    region: "side",
    list: () => [
      {
        get title() {
          return ctx.t("title")
        },
        id: "inspector",
        pinned: true,
        closable: false,
      },
    ],
    render: (props) => <Live session={props.session} />,
  }

  ctx.add(Panel, () => {
    const session = ctx.sessions.current()

    if (!session?.project) return

    return panel
  })
}

export default setup
