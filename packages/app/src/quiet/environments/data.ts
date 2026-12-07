import { createEffect, createMemo, createResource, onCleanup } from "solid-js"
import { useModels } from "@/providers/models/models"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { reasonOf, settled, useSettingsRpc } from "../settings/data"
import { whenAvailable } from "../settings/retry"
import { environmentsClient } from "./client"
import type { EnvironmentsActions, EnvironmentsProps } from "./page"
import { modelChoices } from "./view"
import { projectName } from "../location/places"

/** Everything the Environments page shows, read from and written to the server's molly.environments RPC. */
export function createEnvironmentsData() {
  const t = useLanguage().t
  const platform = usePlatform()
  const { ctx } = useSettingsRpc()
  const models = useModels()

  const client = createMemo(() => {
    const entry = ctx()

    return entry ? environmentsClient(entry.sdk.api) : undefined
  })

  const [list, { mutate }] = createResource(client, (api) => whenAvailable(() => api.list()))

  // After a write the list is read again, so the page shows what the file says (the server's order, its times). A read that
  // fails here is not the write's failure: the server's `changed` event brings the list up to date when it can.
  const reload = async () => {
    const api = client()

    if (api) mutate(await api.list().catch(() => settled(list)))
  }

  createEffect(() => {
    const api = client()

    if (!api) return

    // Another window, or the composer's picker, changed the file.
    onCleanup(api.onChanged(() => void reload()))
  })

  const need = () => {
    const api = client()

    if (!api) throw new Error(t("quiet.settings.loading"))

    return api
  }

  const canPick = () => platform.platform === "desktop"

  const actions: EnvironmentsActions = {
    save: async (input) => {
      await need().save(input)
      await reload()
    },
    setLocal: async (settings) => {
      await need().setLocal(settings)
      await reload()
    },
    remove: async (id) => {
      await need().remove(id)
      await reload()
    },
    presets: () => need().presets(),
    importKeys: async (keys) => {
      const result = await need().import(keys)

      await reload()

      return result
    },
    pickFolder: async () => {
      if (platform.platform !== "desktop") return undefined

      const picked = await platform.openDirectoryPickerDialog({ title: t("quiet.environments.folder.pick") })

      return Array.isArray(picked) ? picked[0] : (picked ?? undefined)
    },
  }

  // Getters, so the page reads the latest answer when it spreads this: one object, no remounting.
  const props: EnvironmentsProps = {
    get list() {
      return settled(list)!
    },
    get models() {
      return modelChoices(models.listed())
    },
    get canPick() {
      return canPick()
    },
    actions,
    // The repository of a folder, from the projects the server knows (no request: the list is already loaded).
    repo: (path) => {
      const project = ctx()?.projects.forDirectory(path)

      return project ? projectName(project) : undefined
    },
  }

  return {
    props,
    ready: () => !!settled(list),
    failure: () => (list.error ? reasonOf(t, list.error) : undefined),
    retry: () => void need().list().then(mutate).catch(() => undefined),
  }
}
