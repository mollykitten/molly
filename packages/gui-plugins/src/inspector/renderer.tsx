import { createMemo, Show } from "solid-js"
import { Command, Panel, Slot, Style, type MountedSession, type Plugin } from "@opencode/plugin/gui"
import { Changes } from "@opencode/plugin/gui/review"
import styles from "./inspector.css?inline"
import { sampleChrome } from "./mock"
import type { SessionChrome } from "./model"
import { HeaderStatus, InspectorView } from "./view"
import type definition from "./index"

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const changes = ctx.use(Changes)

  ctx.add(Style, styles)

  const review = createMemo(() => {
    const live = changes()

    return live.status === "active" ? live.value : undefined
  })

  // The sample state is for development builds only, behind a stored switch.
  const mock = () => import.meta.env.DEV && ctx.stores.dev.value.mock

  // What exists today: the session's running subagents. Everything else waits for its backend or the sample flag.
  const chrome = (session: MountedSession): SessionChrome => {
    if (mock()) return sampleChrome

    const team = session.background
      .filter((task) => task.type === "subagent")
      .map((task) => ({
        name: task.agent ?? task.label,
        role: task.label,
        state: "running" as const,
        word: "working" as const,
      }))

    return team.length > 0 ? { team } : {}
  }

  ctx.add(Command, () => ({
    id: "mock",
    title: ctx.t("command.mock"),
    description: ctx.t("command.mock.description"),
    enabled: import.meta.env.DEV,
    run: () => ctx.stores.dev.update((draft) => void (draft.mock = !draft.mock)),
  }))

  ctx.add(Slot, {
    at: "session.header",
    order: 30,
    render: (input) => (
      <Show when={mock()}>
        <HeaderStatus t={ctx.t} chrome={chrome(input.session)} />
      </Show>
    ),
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
    render: (props) => (
      <InspectorView
        t={ctx.t}
        changes={review()?.diffs(props.session) ?? []}
        chrome={chrome(props.session)}
        onFullDiff={() => review()?.open(props.session)}
      />
    ),
  }

  ctx.add(Panel, () => {
    const session = ctx.sessions.current()

    if (!session?.project) return

    return panel
  })
}

export default setup
