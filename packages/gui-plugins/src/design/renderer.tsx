import { createSignal, lazy, onCleanup, Suspense } from "solid-js"
import { Design } from "@molly/plugin-design/rpc"
import { Command, createKeyed, MenuItem, Panel, type MountedSession, type PanelTab, type Plugin } from "@opencode/plugin/gui"
import { onIdle } from "@opencode/plugin/gui/builtin"
import { DesignExport } from "./contract"
import type definition from "./index"

const TAB = "main"

/**
 * The Design tab of a session's side region: a live viewer of the canvas the agent draws on. The server plugin serves
 * the viewer on loopback; this entry only frames it. When the agent starts a canvas, the tab opens and re-points.
 */
const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const key = `${ctx.id}:${TAB}`
  const DesignView = lazy(() => import("./panel"))
  // The tab is small; load it while idle so it opens without a blank frame.
  onCleanup(onIdle(() => void DesignView.preload()))

  // Counts the canvases the agent started, so the open tab asks the server where to point again.
  const [opened, setOpened] = createSignal(0)

  const tab: PanelTab = {
    id: TAB,
    get title() {
      return ctx.t("tab.title")
    },
  }

  ctx.add(Panel, {
    id: TAB,
    region: "side",
    wide: true,
    // Screen 11 at 1440px: the conversation keeps about 400px and the panel the rest.
    width: 980,
    list: (input) => (input.open.includes(TAB) ? [tab] : []),
    render: (props) => (
      <Suspense>
        <DesignView session={props.session} version={opened} />
      </Suspense>
    ),
  })

  const show = (session: MountedSession | undefined) => {
    if (session) ctx.layout.open(key, session, { tab: "select" })
  }

  // Choosing the Design agent opens the tab, once per session in this run: a tab the user then closes stays closed.
  const greeted = new Set<string>()
  createKeyed(
    () => {
      const session = ctx.sessions.current()

      return session && ctx.screen.current()?.composer.agent() === "design" ? session : undefined
    },
    (session) => {
      if (greeted.has(session.key) || ctx.layout.narrow()) return

      greeted.add(session.key)
      show(session)
    },
  )

  // Renders for the agent's `design_export` need main, so only a desktop window whose main entry runs answers them.
  const exporter = ctx.use(DesignExport)

  // The agent started or took over a canvas in a session: show the tab there, and make an open tab follow it.
  createKeyed(
    () => ctx.sessions.current()?.server,
    (server) => {
      const stop = server.client.rpc(Design.Definition).events.on("opened", (event) => {
        setOpened((count) => count + 1)
        const target = ctx.sessions.list().find((ref) => ref.server.id === server.id && ref.id === event.data.sessionID)
        const session = ctx.sessions.current()

        // Only the routed session has a mounted object; the tab of any other opens once the user visits it.
        if (target && session?.key === target.key) ctx.layout.open(key, session, { tab: "select", background: true })
      })

      // The user pressed "Send to agent" in the canvas: each comment becomes a chip in the composer of the session whose
      // Design tab is open here, and goes out only when the user presses send, unless automatic sending is on.
      const stopComments = server.client.rpc(Design.Definition).events.on("comments", (event) => {
        const session = ctx.sessions.current()
        const screen = ctx.screen.current()

        if (!session || !screen || session.directory !== event.data.directory) return

        if (ctx.layout.state(key, session) === "closed") return

        for (const note of event.data.notes) {
          const commentID = `design:${note.commentID}`
          // One chip per comment: sending the same comment again replaces its chip.
          screen.composer.detach(commentID)
          screen.composer.attach({
            type: "note",
            origin: ctx.id,
            commentID,
            label: note.label,
            subtitle: ctx.t("note.subtitle"),
            icon: ctx.icons.design,
            subject: note.subject,
            comment: note.comment,
          })

          if (ctx.stores.comments.value?.autoSend) screen.composer.send(commentID)
        }
      })

      // The agent asked to see an artboard: the first window to take the job renders it in main and sends the file back.
      const stopRender = server.client.rpc(Design.Definition).events.on("render", (event) => {
        const live = exporter()

        if (live.status !== "active") return
        const rpc = server.client.rpc(Design.Definition)
        const location = { location: { directory: event.data.directory } }
        const requestID = event.data.requestID

        void (async () => {
          const job = await rpc.job({ requestID }, location)

          if (!job) return

          const answer = await live.value
            .render({ page: job.board, format: job.format, scale: job.scale, transparent: job.transparent })
            .then(
              (result) =>
                // The server takes no more than this; a larger file is answered with why, not left to time out.
                result.data.length > Design.MAX_RENDER_BASE64
                  ? { requestID, error: `the file is too large to send back (${Math.round((result.data.length * 3) / 4 / 1024 / 1024)} MB); use a smaller scale` }
                  : { requestID, data: result.data, scale: result.scale, errors: result.errors },
              (error: Error) => ({ requestID, error: error.message }),
            )

          // An answer the server refuses still ends the job, so the agent is not left waiting for the deadline.
          await rpc.rendered(answer, location).catch((error: Error) => rpc.rendered({ requestID, error: error.message }, location))
        })().catch((error: Error) => console.error("[design] render for the agent failed", error))
      })

      onCleanup(() => {
        stop()
        stopComments()
        stopRender()
      })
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

  ctx.add(
    Command,
    (): Command => ({
      id: "auto-send",
      title: ctx.stores.comments.value?.autoSend ? ctx.t("command.autosend.off") : ctx.t("command.autosend.on"),
      description: ctx.t("command.autosend.description"),
      group: ctx.t("command.category"),
      keywords: "comments automatic",
      run: () => ctx.stores.comments.update((draft) => void (draft.autoSend = !draft.autoSend)),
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
      icon: ctx.icons.design,
      order: 20,
      run: () => show(session),
    }
  })
}

export default setup
