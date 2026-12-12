import { Show } from "solid-js"
import { Badge, Button, Inline, ListItem, Text } from "@molly/quiet-kit"
import { usePlugin, type ServerRow } from "@opencode/plugin/gui"
import { sshName } from "./name"
import type { SshController } from "./state"

/** A saved SSH server in the host's list of servers: an `li`, drawn with the host's state badge and row actions. */
export default function SshRow(props: { row: ServerRow; id: string; ssh: SshController }) {
  const plugin = usePlugin()
  const pending = () => props.ssh.pending(props.id)

  return (
    <Show when={props.ssh.item(props.id)}>
      {(item) => {
        const indicator = () => {
          if (item().stage === "ready") return props.row.health() ?? { healthy: true }

          if (item().stage === "incompatible") return { healthy: false, incompatible: true }

          if (item().stage === "failed") return { healthy: false }

          return undefined
        }

        const name = () => sshName(item().config)
        const failure = () => (item().stage === "ready" || item().stage === "connecting" ? undefined : item().error)

        return (
          <ListItem
            quiet="serverRow"
            data-server={props.row.key}
            title={<bdi dir={item().config.name ? "auto" : "ltr"}>{name()}</bdi>}
            meta={
              <>
                <Badge>{plugin.t("label")}</Badge>
                <props.row.Indicator
                  health={indicator()}
                  connecting={item().stage === "connecting" || pending()}
                  auth={item().stage === "authentication" && !pending()}
                />
                <Show when={item().stage === "ready" && props.row.health()?.version}>
                  {(version) => (
                    <Text size="caption" tone="muted">
                      v{version()}
                    </Text>
                  )}
                </Show>
              </>
            }
            description={<bdi dir="ltr">{item().config.target}</bdi>}
            actions={
              <Inline gap={2} wrap justify="end">
                {/* Connect and authenticate are this plugin's own row menu items, drawn by the host among them. */}
                <props.row.Items />
                <Button
                  size="sm"
                  variant="danger"
                  aria-label={plugin.t("row.remove", { name: name() })}
                  onClick={() => void props.row.remove()}
                >
                  {plugin.t("menu.delete")}
                </Button>
              </Inline>
            }
          >
            <Show when={failure()}>
              {(error) => (
                <Text size="small" tone="danger">
                  {plugin.t(`error.${error()}`)}
                </Text>
              )}
            </Show>
          </ListItem>
        )
      }}
    </Show>
  )
}
