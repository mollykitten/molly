import { createMemo, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { serverPagesConnection } from "@/settings/servers/machine"
import { SettingsServerDataScope } from "@/settings/server-scope"
import { useSettingsSurface } from "@/settings/surface"
import { EmptyState, LinkButton, SettingsPage } from "@molly/quiet-kit"
import { createProjectsData } from "./data"
import { takeRequestedProject } from "./open"
import { QuietProjects } from "./page"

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
  const data = createProjectsData(takeRequestedProject())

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
  const surface = useSettingsSurface()

  const reachable = createMemo(() => {
    const entry = surface.server()

    return entry && serverPagesConnection(entry.availability)
  })

  return (
    <Show when={reachable()} keyed fallback={<Status />}>
      {(server) => (
        <SettingsServerDataScope server={server}>
          <ProjectsBody />
        </SettingsServerDataScope>
      )}
    </Show>
  )
}
