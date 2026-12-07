import { createMemo, Show } from "solid-js"
import { useSettingsSurface } from "@/settings/surface"
import { serverPagesConnection } from "@/settings/servers/machine"
import { SettingsServerDataScope } from "@/settings/server-scope"
import { createSettingsUsage } from "./data"
import { QuietUsage } from "./page"

function UsageBody() {
  const surface = useSettingsSurface()
  const usage = createSettingsUsage()

  return (
    <QuietUsage
      state={usage.state()}
      failure={usage.failure()}
      now={usage.now()}
      retry={() => void usage.refresh()}
      refresh={() => void usage.refresh()}
      refreshing={usage.refreshing()}
      openModels={() => surface.open("models")}
    />
  )
}

/** Settings, Usage, on the server the settings screen shows. */
export function UsagePage() {
  const surface = useSettingsSurface()

  const reachable = createMemo(() => {
    const entry = surface.server()

    return entry && serverPagesConnection(entry.availability)
  })

  return (
    <Show when={reachable()} keyed fallback={<QuietUsage state={undefined} now={Date.now()} retry={() => {}} refresh={() => {}} openModels={() => {}} />}>
      {(server) => (
        <SettingsServerDataScope server={server}>
          <UsageBody />
        </SettingsServerDataScope>
      )}
    </Show>
  )
}
