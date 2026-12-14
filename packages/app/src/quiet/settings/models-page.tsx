import { Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { EmptyState, LinkButton, SettingsPage } from "@molly/quiet-kit"
import { createModelsData } from "./models-data"
import { QuietModels } from "./models"
import { PerServer } from "./per-server"

function Status(props: { failure?: string; retry?: () => void }) {
  const t = useLanguage().t

  return (
    <SettingsPage>
      <EmptyState
        tone={props.failure ? "error" : "loading"}
        action={
          <Show when={props.failure && props.retry}>
            <LinkButton onClick={() => props.retry?.()}>{t("quiet.settings.retry")}</LinkButton>
          </Show>
        }
      >
        {props.failure ? t("quiet.settings.unavailable", { reason: props.failure }) : t("quiet.settings.loading")}
      </EmptyState>
    </SettingsPage>
  )
}

function ModelsBody() {
  const data = createModelsData()

  return (
    <Show when={data.ready()} fallback={<Status failure={data.failure()} retry={data.retry} />}>
      <QuietModels {...data.props} />
    </Show>
  )
}

/**
 * Settings, Models. The page needs the model catalog and the server's integrations, which upstream's per-server pages
 * get from a data scope around them; the Quiet screen has none of its own, so it opens the same scope here.
 */
export function ModelsPage() {
  const t = useLanguage().t

  return <PerServer title={t("quiet.settings.nav.models")}>{() => <ModelsBody />}</PerServer>
}
