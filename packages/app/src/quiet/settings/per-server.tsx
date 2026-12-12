import { createMemo, createSignal, Match, Show, Switch, type JSX } from "solid-js"
import { useDialog } from "@opencode/ui/context/dialog"
import { Button, EmptyState, Inline, LinkButton, Select, SettingsHeadControl, SettingsPage } from "@molly/quiet-kit"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerConnection } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { SettingsServerDataScope } from "@/settings/server-scope"
import { useSettingsServers, type SettingsServer } from "@/settings/servers/inventory"
import { useSettingsSurface } from "@/settings/surface"
import { serverPageGate, type ServerStatus } from "./servers-view"

/** Which server the page shows, offered once more than one is listed. */
function ServerSelect(props: { servers: readonly SettingsServer[]; value: string; onChange: (key: string) => void }) {
  const t = useLanguage().t

  return (
    <Select
      label={t("quiet.servers.select.label")}
      button={t("quiet.servers.select.button", { name: props.servers.find((item) => item.key === props.value)?.name ?? "" })}
      items={props.servers.map((server) => ({ value: server.key, label: server.name }))}
      value={props.value}
      onChange={props.onChange}
      align="end"
      action="settings-server"
      quiet="serverSelect"
    />
  )
}

/** A server whose settings cannot be read: where it stands, and the way back. */
function Unavailable(props: { server: SettingsServer; status: ServerStatus; title: string; openServers: () => void }) {
  const t = useLanguage().t
  const global = useGlobal()
  const dialog = useDialog()
  const [busy, setBusy] = createSignal(false)

  const connection = () => props.server.availability.status !== "starting" && props.server.connection
  const http = () => {
    const found = connection()

    return found && found.type === "http" ? found : undefined
  }
  // Signing in to an HTTP server edits its saved password; a plugin's `connect` asks what it needs itself.
  const signIn = () => props.status.state === "signIn" && (!!http() || !!props.server.source?.entry.connect)

  const reconnect = () => {
    const conn = http()

    if (conn && props.status.state === "signIn")
      return void import("@/servers/connect/dialog").then(({ DialogServer }) =>
        dialog.show(() => <DialogServer mode="edit" server={conn} />),
      )

    const connect = props.server.source?.entry.connect

    setBusy(true)
    void Promise.resolve(connect ? connect() : global.servers.retry()).finally(() => setBusy(false))
  }

  return (
    <SettingsPage title={props.title}>
      <EmptyState
        tone="error"
        quiet="serverUnavailable"
        title={t(`quiet.servers.unavailable.${props.status.state}`, { name: props.server.name })}
        action={
          <Inline gap={3} wrap align="baseline">
            <Button size="sm" loading={busy()} onClick={reconnect}>
              {signIn() ? t("quiet.servers.action.signIn") : t("quiet.servers.reconnect")}
            </Button>
            <LinkButton tone="muted" onClick={props.openServers}>
              {t("quiet.servers.open")}
            </LinkButton>
          </Inline>
        }
      />
    </SettingsPage>
  )
}

/**
 * The frame of a Settings page that shows one server: it chooses the server when several are listed, says where an
 * unreachable one stands, and gives the page the server's data scope. `title` names the page while the server cannot.
 */
export function PerServer(props: { title: string; children: (server: ServerConnection.Any) => JSX.Element }) {
  const t = useLanguage().t
  const surface = useSettingsSurface()
  const servers = useSettingsServers()

  const gate = createMemo(() => serverPageGate(surface.server()))
  const connection = createMemo(() => {
    const found = gate()

    return found.type === "ready" ? found.connection : undefined
  })

  const control = () => (
    <ServerSelect servers={servers()} value={surface.server()?.key ?? ""} onChange={surface.selectServer} />
  )

  const unavailable = () => {
    const found = gate()
    const server = surface.server()

    return found.type === "unavailable" && server ? { server, status: found.status } : undefined
  }

  return (
    <SettingsHeadControl control={servers().length > 1 ? control : undefined}>
      <Switch>
        <Match when={connection()} keyed>
          {(server) => <SettingsServerDataScope server={server}>{props.children(server)}</SettingsServerDataScope>}
        </Match>
        <Match when={unavailable()}>
          {(found) => (
            // Another server's state starts with its button at rest.
            <Show when={found().server.key} keyed>
              {(_key) => (
                <Unavailable
                  server={found().server}
                  status={found().status}
                  title={props.title}
                  openServers={() => surface.open("servers")}
                />
              )}
            </Show>
          )}
        </Match>
        <Match when={gate().type === "connecting"}>
          <SettingsPage title={props.title}>
            <EmptyState tone="loading">{t("quiet.settings.loading")}</EmptyState>
          </SettingsPage>
        </Match>
      </Switch>
    </SettingsHeadControl>
  )
}
