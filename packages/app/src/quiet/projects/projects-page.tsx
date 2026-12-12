import { Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { EmptyState, LinkButton, SettingsPage } from "@molly/quiet-kit"
import { createProjectsData } from "./data"
import { QuietProjects } from "./page"
import { PerServer } from "../settings/per-server"

function Status(props: { failure?: string; retry?: () => void }) {
  const t = useLanguage().t

  return (
    <SettingsPage page="projects" title={t("quiet.projects.title")} description={t("quiet.projects.description")}>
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

function ProjectsBody() {
  const data = createProjectsData()

  return (
    <Show when={data.ready()} fallback={<Status failure={data.failure()} retry={data.retry} />}>
      <QuietProjects {...data.props} />
    </Show>
  )
}

/**
 * Settings, Projects. The editor's model list comes from the server's catalog, which the Quiet screen has no scope of its
 * own for, so the page opens the same one Models does.
 */
export function ProjectsPage() {
  const t = useLanguage().t

  return <PerServer title={t("quiet.projects.title")}>{() => <ProjectsBody />}</PerServer>
}
