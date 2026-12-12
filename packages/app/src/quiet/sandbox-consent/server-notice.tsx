import { Show } from "solid-js"
import { MollySettings } from "@opencode/schema/molly-settings"
import { useServer } from "@/runtime/server/current"
import { useServers } from "@/runtime/server/registry"
import { SandboxConsentNotice } from "./notice"
import { createSandboxConsent } from "./store"

/** The notice for the server of the session or draft on screen, never for the one Settings shows. */
export function ServerSandboxNotice(props: { directory: string | undefined }) {
  const server = useServer()
  const servers = useServers()

  const consent = createSandboxConsent(() => ({
    server: server.key,
    directory: props.directory,
    client: () => server.ctx.sdk.api.rpc(MollySettings.Definition),
  }))

  return (
    <Show when={consent.state() === "ask" && !consent.dismissed()}>
      <SandboxConsentNotice
        name={servers.label(server.conn)}
        busy={consent.busy()}
        error={consent.error()}
        onAllow={() => void consent.allow()}
        onDismiss={consent.dismiss}
      />
    </Show>
  )
}
