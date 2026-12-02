import { createMemo, For, Show } from "solid-js"
import { Panel, Style, type MountedSession, type Plugin } from "@opencode/plugin/gui"
import { Changes } from "@opencode/plugin/gui/review"
import styles from "./inspector.css?inline"
import type definition from "./index"

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const changes = ctx.use(Changes)

  ctx.add(Style, styles)

  const review = createMemo(() => {
    const live = changes()

    return live.status === "active" ? live.value : undefined
  })

  const Section = (props: { session: MountedSession }) => {
    const diffs = () => review()?.diffs(props.session) ?? []
    const team = () => props.session.background.filter((task) => task.type === "subagent")

    return (
      <div data-component="quiet-inspector">
        <section data-slot="inspector-section">
          <div data-slot="inspector-head">
            <h3>{ctx.t("changes.title")}</h3>
            <Show when={diffs().length > 0}>
              <button type="button" onClick={() => review()?.open(props.session)}>
                {ctx.t("changes.full")}
              </button>
            </Show>
          </div>
          <Show when={diffs().length > 0} fallback={<span data-slot="inspector-muted">{ctx.t("changes.empty")}</span>}>
            <For each={diffs()}>
              {(diff) => (
                <div data-slot="inspector-row">
                  <span data-slot="inspector-file">{diff.file}</span>
                  <span data-slot="inspector-counts">
                    <Show when={diff.additions > 0}>
                      <span data-kind="add">+{diff.additions}</span>
                    </Show>{" "}
                    <Show when={diff.deletions > 0}>
                      <span data-kind="del">−{diff.deletions}</span>
                    </Show>
                  </span>
                </div>
              )}
            </For>
          </Show>
        </section>

        <Show when={team().length > 0}>
          <section data-slot="inspector-section">
            <h3>{ctx.t("team.title")}</h3>
            <For each={team()}>
              {(task) => (
                <div data-slot="inspector-row">
                  <span>
                    {task.agent ?? task.label} <span data-slot="inspector-muted">· {task.label}</span>
                  </span>
                  <span data-slot="inspector-state">{ctx.t("team.working")}</span>
                </div>
              )}
            </For>
          </section>
        </Show>
      </div>
    )
  }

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
    render: (props) => <Section session={props.session} />,
  }

  ctx.add(Panel, () => {
    const session = ctx.sessions.current()

    if (!session?.project) return

    return panel
  })
}

export default setup
