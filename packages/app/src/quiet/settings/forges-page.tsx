import { Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { EmptyState, LinkButton, SettingsPage } from "@opencode/quiet-kit"
import { createForgesData } from "./forges-data"
import { QuietForges } from "./forges"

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

/** Settings, Forges. It only needs the server's `molly.git` RPC, so there is no data scope around it. */
export function ForgesPage() {
  const data = createForgesData()

  return (
    <Show when={data.ready()} fallback={<Status failure={data.failure()} retry={data.retry} />}>
      <QuietForges {...data.props} />
    </Show>
  )
}
