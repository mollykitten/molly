import { createSignal, lazy, onCleanup, Suspense } from "solid-js"
import { debounce } from "@solid-primitives/scheduled"
import { Team } from "@opencode/plugin-team/rpc"
import { Routing } from "@opencode/plugin-team/routing/rpc"
import { Command, createKeyed, MenuItem, Panel, type MountedSession, type PanelTab, type Plugin } from "@opencode/plugin/gui"
import { onIdle } from "@opencode/plugin/gui/builtin"
import type definition from "./index"

const TAB = "main"

/** Trailing delay that folds a burst of usage and execution events into one re-read of the Team data. */
const REFRESH_MS = 250

/**
 * The Team tab of a session's side region: the brain, each role with its model and state, the advisor, and what the
 * session cost. The server's team plugin builds the data and serves it over its RPC; this entry only lists the tab and
 * tells it to re-read when a role starts, finishes or spends.
 *
 * Built as a standalone section: when the Quiet inspector lands, its Team section adopts `panel.tsx` as its body.
 */
const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const key = `${ctx.id}:${TAB}`
  const TeamView = lazy(() => import("./panel"))
  // The tab is small; load it while idle so it opens without a blank frame.
  onCleanup(onIdle(() => void TeamView.preload()))

  // Counts the changes the server reported, so an open tab asks for the data again.
  const [changes, setChanges] = createSignal(0)
  const refresh = debounce(() => setChanges((count) => count + 1), REFRESH_MS)
  onCleanup(() => refresh.clear())

  const tab: PanelTab = {
    id: TAB,
    get title() {
      return ctx.t("tab.title")
    },
  }

  ctx.add(Panel, {
    id: TAB,
    region: "side",
    width: 360,
    list: (input) => (input.open.includes(TAB) ? [tab] : []),
    render: (props) => (
      <Suspense>
        <TeamView session={props.session} changes={changes} />
      </Suspense>
    ),
  })

  const show = (session: MountedSession | undefined) => {
    if (session) ctx.layout.open(key, session, { tab: "select" })
  }

  // The server publishes `changed` with the brain's session id; only the session on screen re-reads.
  createKeyed(
    () => ctx.sessions.current()?.server,
    (server) => {
      const stop = server.client.rpc(Team.Definition).events.on("changed", (event) => {
        if (event.data.sessionID === ctx.sessions.current()?.id) refresh()
      })

      // Routing decisions and spend change the same section, so they ask it to read again too.
      const stopRouting = server.client.rpc(Routing.Definition).events.on("changed", (event) => {
        if (event.data.sessionID === ctx.sessions.current()?.id) refresh()
      })

      onCleanup(stop)
      onCleanup(stopRouting)
    },
  )

  ctx.add(
    Command,
    (): Command => ({
      id: "open",
      title: ctx.t("command.title"),
      group: ctx.t("command.category"),
      enabled: !!ctx.sessions.current() && !ctx.layout.narrow(),
      run: () => show(ctx.sessions.current()),
    }),
  )

  ctx.add(MenuItem, (): MenuItem | undefined => {
    const session = ctx.sessions.current()

    if (!session || ctx.layout.narrow()) return undefined

    return {
      menu: "session.panel",
      id: "open",
      title: ctx.t("tab.title"),
      description: ctx.t("menu.description"),
      opened: ctx.layout.state(key, session) !== "closed",
      icon: ctx.icons.team,
      order: 25,
      run: () => show(session),
    }
  })
}

export default setup
