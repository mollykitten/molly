import { createMemo, For, mapArray, Show, untrack } from "solid-js"
import { MollySettings } from "@opencode/schema/molly-settings"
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
import { QuietSandboxSection, type SandboxServerRow } from "@/quiet/sandbox-consent/section"
import { createSandboxConsent } from "@/quiet/sandbox-consent/store"
import { HostServerRow, QuietServers } from "./servers"
import { indicatorState, serverActions, serverStatus, type ServerAction } from "./servers-view"

type Controller = ReturnType<typeof useServerCollectionController>

/** Removing a server asks first: it forgets the server here and leaves the machine as it was. */
function useConfirmRemove(controller: Controller) {
  const dialog = useDialog()
  const t = useLanguage().t

  return (server: Pick<SettingsServer, "key" | "name">) =>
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
export function PluginRow(props: { server: Pick<SettingsServer, "key" | "name" | "source">; controller: Controller }) {
  const t = useLanguage().t
  const confirmRemove = useConfirmRemove(props.controller)
  // The entry changes with every state update; its row follows the plugin's state on its own.
  const source = untrack(() => props.server.source!)

  const row: ServerRow = {
    key: props.server.key,
    health: () => toPluginHealth(props.controller.collection.health()[props.server.key]),
    Indicator: (input) => (
      <ConnectionBadge state={indicatorState(input)} label={t(`quiet.servers.state.${indicatorState(input)}`)} />
    ),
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

/**
 * The connected servers that have something to say about running commands with no sandbox. Each is asked through its own
 * client, whichever server the window has selected.
 */
function createSandboxRows(servers: () => readonly SettingsServer[], keys: () => readonly ServerConnection.Key[]) {
  const global = useGlobal()

  const consents = mapArray(keys, (key) => {
    const find = () => servers().find((server) => server.key === key)

    const connected = createMemo(() => {
      const server = find()

      return !!server && serverStatus(server).state === "connected"
    })

    const consent = createSandboxConsent(() => {
      const ctx = connected() ? global.serverCtx(key) : undefined

      return ctx && { server: key, client: () => ctx.sdk.api.rpc(MollySettings.Definition) }
    })

    return { key, consent, name: () => find()?.name ?? key }
  })

  return createMemo(() =>
    consents().flatMap((item): SandboxServerRow[] => {
      const state = item.consent.state()

      if (!state) return []

      return [
        {
          key: item.key,
          name: item.name(),
          consent: state,
          busy: item.consent.busy(),
          error: item.consent.error(),
          allow: () => void item.consent.allow(),
          withdraw: () => void item.consent.withdraw(),
        },
      ]
    }),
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
  const sandbox = createSandboxRows(servers, keys)

  return (
    <QuietServers
      sandbox={<QuietSandboxSection servers={sandbox()} />}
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
