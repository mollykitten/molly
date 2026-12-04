import { createMemo, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { serverPagesConnection } from "@/settings/servers/machine"
import { SettingsServerDataScope } from "@/settings/server-scope"
import { useSettingsSurface } from "@/settings/surface"
import { createExtensionsData } from "./extensions-data"
import { QuietExtensions } from "./extensions"

function Status(props: { failure?: string; retry?: () => void }) {
  const t = useLanguage().t

  return (
    <div class="qs-empty" role={props.failure ? "alert" : "status"}>
      {props.failure ? t("quiet.settings.unavailable", { reason: props.failure }) : t("quiet.settings.loading")}
      <Show when={props.failure && props.retry}>
        {" "}
        <a
          href="#"
          class="qs-link"
          onClick={(event) => {
            event.preventDefault()
            props.retry?.()
          }}
        >
          {t("quiet.settings.retry")}
        </a>
      </Show>
    </div>
  )
}

function ExtensionsBody() {
  const data = createExtensionsData()

  return (
    <Show when={data.ready()} fallback={<Status failure={data.failure()} retry={data.retry} />}>
      <QuietExtensions {...data.props()} />
    </Show>
  )
}

/** Settings, Extensions. The sign-in of a remote MCP server uses the server's own dialogs, so the page opens the server's data scope. */
export function ExtensionsPage() {
  const surface = useSettingsSurface()

  const reachable = createMemo(() => {
    const entry = surface.server()

    return entry && serverPagesConnection(entry.availability)
  })

  return (
    <Show when={reachable()} keyed fallback={<Status />}>
      {(server) => (
        <SettingsServerDataScope server={server}>
          <ExtensionsBody />
        </SettingsServerDataScope>
      )}
    </Show>
  )
}
