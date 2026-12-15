import { Button, EmptyState, Inline, LinkButton, Select, SettingsPage } from "@molly/quiet-kit"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerStatus } from "./servers-view"

/** Which server the page shows, offered once more than one is listed. */
export function ServerSelect(props: {
  servers: readonly { key: string; name: string }[]
  value: string
  onChange: (key: string) => void
  defaultOpen?: boolean
}) {
  const t = useLanguage().t

  return (
    <Select
      label={t("quiet.servers.select.label")}
      button={t("quiet.servers.select.button", { name: props.servers.find((item) => item.key === props.value)?.name ?? "" })}
      items={props.servers.map((server) => ({ value: server.key, label: server.name }))}
      value={props.value}
      onChange={props.onChange}
      align="end"
      defaultOpen={props.defaultOpen}
      action="settings-server"
      quiet="serverSelect"
    />
  )
}

/** A page whose server cannot be read: where the server stands, and the way back. */
export function ServerUnavailable(props: {
  /** The page's own title, so it keeps its place while its server is away. */
  title: string
  name: string
  state: ServerStatus["state"]
  /** The way back is a sign-in, not another attempt. */
  signIn: boolean
  busy: boolean
  onReconnect: () => void
  onOpenServers: () => void
}) {
  const t = useLanguage().t

  return (
    <SettingsPage title={props.title}>
      <EmptyState
        tone="error"
        quiet="serverUnavailable"
        title={t(`quiet.servers.unavailable.${props.state}`, { name: props.name })}
        action={
          <Inline gap={3} wrap align="baseline">
            <Button size="sm" loading={props.busy} onClick={props.onReconnect}>
              {props.signIn ? t("quiet.servers.action.signIn") : t("quiet.servers.reconnect")}
            </Button>
            <LinkButton tone="muted" onClick={props.onOpenServers}>
              {t("quiet.servers.open")}
            </LinkButton>
          </Inline>
        }
      />
    </SettingsPage>
  )
}
