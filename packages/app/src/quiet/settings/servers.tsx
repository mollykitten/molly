import { For, Show, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { Badge, Button, ConnectionBadge, EmptyState, Inline, List, ListItem, SettingsPage } from "@molly/quiet-kit"
import type { ServerAction, ServerStatus } from "./servers-view"

export type ServersAddItem = { id: string; title: string; run: () => void }

export type ServersProps = {
  /** The "server.add" menu items of the GUI plugins; none on a build that has no way to add a server. */
  add: readonly ServersAddItem[]
  /** No server but this computer is listed. */
  alone: boolean
  /** One `ListItem` per server: the host's rows and the plugins' own. */
  children: JSX.Element
  /** The servers with no sandbox (`sandbox-consent/section`); draws nothing when there is none. */
  sandbox?: JSX.Element
}

/** Settings, Servers: this computer and the machines Molly works on, each with where it stands and what can be done. */
export function QuietServers(props: ServersProps) {
  const t = useLanguage().t

  return (
    <SettingsPage
      page="servers"
      title={t("quiet.servers.title")}
      description={t("quiet.servers.description")}
      actions={
        props.add.length > 0 ? (
          <For each={props.add}>
            {(item) => (
              <Button variant="primary" quiet="addServer" onClick={item.run}>
                {item.title}
              </Button>
            )}
          </For>
        ) : undefined
      }
    >
      <List divided label={t("quiet.servers.title")} quiet="serverList">
        {props.children}
      </List>
      <Show when={props.alone && props.add.length > 0}>
        <EmptyState title={t("quiet.servers.empty.title")} quiet="serversEmpty">
          {t("quiet.servers.empty.body")}
        </EmptyState>
      </Show>
      {props.sandbox}
    </SettingsPage>
  )
}

export type HostServerRowProps = {
  name: string
  /** "This computer" beside this computer's hostname. */
  hint?: string
  /** A plugin's short badge, e.g. "SSH". */
  label?: string
  address?: string
  status: ServerStatus
  actions: readonly ServerAction[]
  onAction: (action: ServerAction) => void
  /** More buttons before the actions, e.g. a plugin's row items. */
  children?: JSX.Element
}

/** A server the host draws itself: this computer, an HTTP server, or a contributed one whose plugin has no row. */
export function HostServerRow(props: HostServerRowProps) {
  const t = useLanguage().t

  const state = () => {
    const word = t(`quiet.servers.state.${props.status.state}`)

    return props.status.version ? `${word} · ${props.status.version}` : word
  }

  return (
    <ListItem
      quiet="serverRow"
      data-server={props.name}
      title={<bdi>{props.name}</bdi>}
      meta={
        <>
          <Show when={props.label}>{(label) => <Badge>{label()}</Badge>}</Show>
          <Show when={props.hint}>{(hint) => <Badge tone="muted">{hint()}</Badge>}</Show>
          <ConnectionBadge state={props.status.state} label={state()} quiet="serverState" />
        </>
      }
      description={props.address}
      actions={
        <Inline gap={2} wrap justify="end">
          {props.children}
          <For each={props.actions}>
            {(action) => (
              <Button
                size="sm"
                variant={action === "remove" ? "danger" : "secondary"}
                aria-label={t(`quiet.servers.action.${action}.label`, { name: props.name })}
                onClick={() => props.onAction(action)}
              >
                {t(`quiet.servers.action.${action}`)}
              </Button>
            )}
          </For>
        </Inline>
      }
    />
  )
}
