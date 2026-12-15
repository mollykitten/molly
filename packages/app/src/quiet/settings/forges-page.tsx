import { Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { EmptyState, LinkButton, SettingsPage } from "@molly/quiet-kit"
import { createForgesData } from "./forges-data"
import { QuietForges } from "./forges"
import { PerServer } from "./per-server"

function Status(props: { failure: string | undefined; retry: () => void }) {
  const t = useLanguage().t

  return (
    <SettingsPage page="forges" title={t("quiet.forges.title")} description={t("quiet.forges.description")}>
      <EmptyState
        tone={props.failure ? "error" : "loading"}
        action={props.failure ? <LinkButton onClick={props.retry}>{t("quiet.settings.retry")}</LinkButton> : undefined}
      >
        {props.failure ? t("quiet.settings.unavailable", { reason: props.failure }) : t("quiet.settings.loading")}
      </EmptyState>
    </SettingsPage>
  )
}

function ForgesBody() {
  const data = createForgesData()

  return (
    <Show when={data.ready()} fallback={<Status failure={data.failure()} retry={data.retry} />}>
      <QuietForges {...data.props} />
    </Show>
  )
}

/** Settings, Forges, on the server the settings screen shows. */
export function ForgesPage() {
  const t = useLanguage().t

  return <PerServer title={t("quiet.forges.title")}>{() => <ForgesBody />}</PerServer>
}
