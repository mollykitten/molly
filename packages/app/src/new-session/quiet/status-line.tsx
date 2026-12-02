import { Show } from "solid-js"
import { useProviders } from "@/providers/catalog/providers"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useWorkspaceLocation } from "@/workspaces/location"
import "./quiet.css"

/** The mono line under the composer: the app version and how many models can be used right now. */
export function QuietStatusLine() {
  const language = useLanguage()
  const platform = usePlatform()
  const sdk = useWorkspaceLocation()
  const providers = useProviders(() => sdk().directory)

  const models = () =>
    providers.connected().reduce((total, provider) => total + Object.keys(provider.models).length, 0)

  return (
    <p data-component="new-session-status">
      <Show when={platform.version}>{(version) => <span>{language.t("new-session.status.version", { version: version() })}</span>}</Show>
      <Show when={providers.ready() && models() > 0}>
        <span>{language.plural("new-session.status.models", models())}</span>
      </Show>
    </p>
  )
}
