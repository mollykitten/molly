import { createMemo, For, Show, untrack } from "solid-js"
import type { ServerRow } from "@opencode/plugin/gui"
import { useDialog } from "@opencode/ui/context/dialog"
import { Button, ConnectionBadge, showConfirm } from "@molly/quiet-kit"
import { useLanguage } from "@/runtime/i18n/language"
import { Contribution } from "@/runtime/plugin/render"
import { useServerAddItems, useServerRowItems } from "@/runtime/plugin/servers"
import { ServerConnection, serverName, useServers } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { useServerCollectionController } from "@/servers/registry/controller"
import { toPluginHealth } from "@/servers/registry/plugin-row"
import { useSettingsServers, type SettingsServer } from "@/settings/servers/inventory"
import { HostServerRow, QuietServers } from "./servers"
import { serverActions, serverStatus, type ServerAction } from "./servers-view"

type Controller = ReturnType<typeof useServerCollectionController>

/** Removing a server asks first: it forgets the server here and leaves the machine as it was. */
function useConfirmRemove(controller: Controller) {
  const dialog = useDialog()
  const t = useLanguage().t

  return (server: SettingsServer) =>
    new Promise<void>((resolve) => {
      showConfirm(dialog, {
        title: t("quiet.servers.remove.title", { name: server.name }),
        description: t("quiet.servers.remove.body"),
        confirmLabel: t("quiet.servers.action.remove"),
        cancelLabel: t("common.cancel"),
        danger: true,
        onConfirm: () => controller.connection.remove(server.key).then(resolve),
        onCancel: () => resolve(),
      })
    })
}

/** The "server.row" menu items of the plugins and Home's show and hide, as buttons in the row. */
function RowItems(props: { server: ServerConnection.Key; controller: Controller }) {
  const t = useLanguage().t
  const items = useServerRowItems(() => props.server)
  const hidden = () => props.controller.connection.isHidden(props.server)

  return (
    <>
      <For each={items()}>
        {(item) => (
          <Button size="sm" disabled={item.enabled?.(props.server) === false} onClick={() => item.run(props.server)}>
            {item.title}
          </Button>
        )}
      </For>
      <Show when={hidden() || props.controller.connection.canHide(props.server)}>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => props.controller.connection.setHidden(props.server, !hidden())}
        >
          {hidden() ? t("server.menu.show") : t("server.menu.hide")}
        </Button>
      </Show>
    </>
  )
}

/** A contributed server's row, drawn by its plugin with the host's parts. */
function PluginRow(props: { server: SettingsServer; controller: Controller }) {
  const t = useLanguage().t
  const confirmRemove = useConfirmRemove(props.controller)
  // The entry changes with every state update; its row follows the plugin's state on its own.
  const source = untrack(() => props.server.source!)

  const row: ServerRow = {
    key: props.server.key,
    health: () => toPluginHealth(props.controller.collection.health()[props.server.key]),
    Indicator: (input) => {
      const state = () => {
        if (input.auth) return "signIn" as const

        if (input.connecting || input.health?.checking) return "connecting" as const

        if (input.health?.incompatible) return "incompatible" as const

        if (!input.health) return "disconnected" as const

        return input.health.healthy ? ("connected" as const) : ("failed" as const)
      }

      return <ConnectionBadge state={state()} label={t(`quiet.servers.state.${state()}`)} />
    },
    remove: () => confirmRemove(props.server),
    Items: () => <RowItems server={props.server.key} controller={props.controller} />,
  }

  return <Contribution plugin={source.plugin}>{() => untrack(() => source.entry.row?.(row))}</Contribution>
}

function HostRow(props: { server: SettingsServer; controller: Controller }) {
  const registry = useServers()
  const global = useGlobal()
  const dialog = useDialog()
  const confirmRemove = useConfirmRemove(props.controller)

  const connection = () => props.server.connection
  const status = () => serverStatus(props.server)

  const actions = () =>
    serverActions({
      state: status().state,
      http: connection()?.type === "http",
      removable: registry.canRemove(props.server.key) || !!props.server.source?.entry.remove,
    })

  const signIn = () => {
    const conn = connection()

    if (conn?.type !== "http") return

    void import("@/servers/connect/dialog").then(({ DialogServer }) =>
      dialog.show(() => <DialogServer mode="edit" server={conn} />),
    )
  }

  const run = (action: ServerAction) => {
    if (action === "retry") return void global.servers.retry()

    if (action === "signIn") return signIn()

    void confirmRemove(props.server)
  }

  return (
    <HostServerRow
      name={props.server.name}
      hint={connection() ? registry.hint(connection()!) : undefined}
      label={props.server.source?.entry.label}
      address={connection() ? serverName(connection(), true) : undefined}
      status={status()}
      actions={actions()}
      onAction={run}
    >
      <RowItems server={props.server.key} controller={props.controller} />
    </HostServerRow>
  )
}

export function ServersPage() {
  const servers = useSettingsServers()
  const registry = useServers()
  const controller = useServerCollectionController()
  const addItems = useServerAddItems()

  // Rows are keyed by the server, so a health poll or a state change does not remount a plugin's row.
  const keys = createMemo(() => servers().map((server) => server.key), [], {
    equals: (a, b) => a.length === b.length && a.every((key, index) => key === b[index]),
  })

  const find = (key: ServerConnection.Key) => servers().find((server) => server.key === key)

  return (
    <QuietServers
      add={addItems().map((item) => ({ id: item.id, title: item.title, run: () => void item.run() }))}
      alone={servers().every((server) => !!server.connection && registry.current(server.connection))}
    >
      <For each={keys()}>
        {(key) => (
          <Show when={find(key)}>
            {(server) => (
              <Show
                when={server().source?.entry.row}
                fallback={<HostRow server={server()} controller={controller} />}
              >
                <PluginRow server={server()} controller={controller} />
              </Show>
            )}
          </Show>
        )}
      </For>
    </QuietServers>
  )
}
