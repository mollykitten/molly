import { createMemo, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { serverPagesConnection } from "@/settings/servers/machine"
import { SettingsServerDataScope } from "@/settings/server-scope"
import { useSettingsSurface } from "@/settings/surface"
import { EmptyState, SettingsPage } from "@molly/quiet-kit"
import { createProvidersData } from "./providers-data"
import { QuietProviders } from "./providers"

function Status() {
  const t = useLanguage().t

  return (
    <SettingsPage>
      <EmptyState tone="loading">{t("quiet.settings.loading")}</EmptyState>
    </SettingsPage>
  )
}

function ProvidersBody() {
  const data = createProvidersData()
  const surface = useSettingsSurface()

  return (
    <Show when={data.ready()} fallback={<Status />}>
      <QuietProviders {...data.props()} connect={surface.view().connect} />
    </Show>
  )
}

/** Settings, Providers. Like Models it needs the server's catalogs, so it opens the same data scope around the page. */
export function ProvidersPage() {
  const surface = useSettingsSurface()

  const reachable = createMemo(() => {
    const entry = surface.server()

    return entry && serverPagesConnection(entry.availability)
  })

  return (
    <Show when={reachable()} keyed fallback={<Status />}>
      {(server) => (
        <SettingsServerDataScope server={server}>
          <ProvidersBody />
        </SettingsServerDataScope>
      )}
    </Show>
  )
}
