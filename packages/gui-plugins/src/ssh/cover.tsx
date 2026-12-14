import { Show } from "solid-js"
import { Button, EmptyState, Mono, Text } from "@molly/quiet-kit"
import { LockIcon } from "@molly/quiet-kit/icons"
import { createKeyed, usePlugin } from "@opencode/plugin/gui"
import { sshName } from "./name"
import type { SshController } from "./state"

export function SshCover(props: { id: string; ssh: SshController }) {
  const plugin = usePlugin()
  const item = () => props.ssh.item(props.id)

  // Offer authentication once per server and visit to a tab. Cancelling must not immediately reopen the prompt, and a
  // sign-in requested again after the server was ready (a new cover) shows the Authenticate button without a dialog.
  // Background hosts never open a dialog here.
  createKeyed(
    () => props.ssh.cover.canOffer(props.id, plugin.dialogs.active()),
    () => props.ssh.cover.offer(props.id, plugin.dialogs.active()),
  )

  return (
    <Show when={item()}>
      {(item) => {
        const connecting = () => props.ssh.pending(props.id)

        return (
          <EmptyState
            fill
            quiet="sshCover"
            icon={<LockIcon />}
            title={plugin.t("session.disconnected")}
            action={
              <Button loading={connecting()} onClick={() => props.ssh.connect(item().config)}>
                {connecting()
                  ? plugin.t("session.connecting")
                  : item().stage === "authentication"
                    ? plugin.t("action.authenticate")
                    : plugin.t("session.reconnect")}
              </Button>
            }
          >
            <Mono dir="auto">{sshName(item().config)}</Mono>
            <Text size="small" tone="muted">
              {plugin.t("session.reconnectDescription")}
            </Text>
            <Show when={item().error}>
              {(error) => (
                <Text size="small" tone="danger" role="alert">
                  {plugin.t(`error.${error()}`)}
                </Text>
              )}
            </Show>
          </EmptyState>
        )
      }}
    </Show>
  )
}
