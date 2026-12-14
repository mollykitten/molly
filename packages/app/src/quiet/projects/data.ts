import { createEffect, createMemo, createResource, createSignal, onCleanup } from "solid-js"
import { useModels } from "@/providers/models/models"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { reasonOf, settled, useSettingsRpc } from "../settings/data"
import { whenAvailable } from "../settings/retry"
import { openClaudeImportAt } from "../claude-import/open"
import { readStartFrom, writeStartFrom, type StartFrom } from "../location/last-place"
import { useDirectoryPicker } from "@/workspaces/selection/picker"
import { projectsClient } from "./client"
import { announceMigration } from "./migration"
import { clearRequestedProject, requestedProject } from "./open"
import type { ProjectsActions, ProjectsProps } from "./page"
import { modelChoices } from "./view"

/** Everything the Projects page shows, read from and written to the server's molly.projects RPC and its project list. */
export function createProjectsData() {
  const language = useLanguage()
  const t = language.t
  const platform = usePlatform()
  const pickDirectory = useDirectoryPicker()
  const { ctx } = useSettingsRpc()
  const models = useModels()

  const client = createMemo(() => {
    const entry = ctx()

    return entry ? projectsClient(entry.sdk.api) : undefined
  })

  const [list, { mutate }] = createResource(client, (api) => whenAvailable(() => api.list()))

  // After a write the list is read again, so the page shows what the file says (the server's order). A read that fails
  // here is not the write's failure: the server's `changed` event brings the list up to date when it can.
  const reload = async () => {
    const api = client()

    if (api) mutate(await api.list().catch(() => settled(list)))
  }

  createEffect(() => {
    const api = client()

    if (!api) return

    // Another window, or the place popover, changed the file.
    onCleanup(api.onChanged(() => void reload()))
  })

  createEffect(() => {
    const api = client()
    const current = settled(list)

    if (api && current) announceMigration(current, api, language)
  })

  const need = () => {
    const api = client()

    if (!api) throw new Error(t("quiet.settings.loading"))

    return api
  }

  const [startFrom, setStartFrom] = createSignal(readStartFrom())

  const start = {
    get value() {
      return startFrom()
    },
    onChange: (value: StartFrom) => {
      writeStartFrom(value)
      setStartFrom(value)
    },
  }

  const actions: ProjectsActions = {
    save: async (projectID, settings) => {
      await need().save(projectID, settings)
      await reload()
    },
    reset: async (projectID) => {
      await need().reset(projectID)
      await reload()
    },
    rename: async (projectID, name) => {
      const entry = ctx()

      if (!entry) throw new Error(t("quiet.settings.loading"))
      await entry.sdk.api.project.update({ projectID, name })
    },
    // The folder is one of the server's: the system dialog for this computer, the in-app browser for another one.
    pickFolder: async () => {
      const server = ctx()?.sdk.server

      if (platform.platform !== "desktop" || !server) return undefined

      return new Promise<string | undefined>((resolve) =>
        pickDirectory({
          server,
          title: t("quiet.projects.folder.pick"),
          onSelect: (picked) => resolve(Array.isArray(picked) ? picked[0] : (picked ?? undefined)),
        }),
      )
    },
    importPresets: () => openClaudeImportAt("presets"),
  }

  // Getters, so the page reads the latest answer when it spreads this: one object, no remounting.
  const props: ProjectsProps = {
    get list() {
      return settled(list)!
    },
    get known() {
      return (ctx()?.projects.unique() ?? []).flatMap((project) =>
        project.id ? [{ projectID: project.id, directory: project.worktree, name: project.name || undefined }] : [],
      )
    },
    get models() {
      return modelChoices(models.listed())
    },
    get canPick() {
      return platform.platform === "desktop"
    },
    get open() {
      return requestedProject()
    },
    onOpened: clearRequestedProject,
    // Only the desktop app knows the Default Project; elsewhere new sessions start in the last place.
    get start() {
      return platform.defaultProjectDirectory ? start : undefined
    },
    actions,
  }

  return {
    props,
    ready: () => !!settled(list),
    failure: () => (list.error ? reasonOf(t, list.error) : undefined),
    retry: () => void need().list().then(mutate).catch(() => undefined),
  }
}