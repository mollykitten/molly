import { createMemo, createResource, createSignal } from "solid-js"
import { MollyGit } from "@opencode/schema/molly-git"
import { MollyModels } from "@opencode/schema/molly-models"
import { useIntegrations } from "@/providers/catalog/integrations"
import { useModels } from "@/providers/models/models"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useSettingsSurface } from "@/settings/surface"
import { connectView } from "@/settings/route"
import { messageOf, reasonOf, settled, useProjectDirectory, useSettingsRpc } from "./data"
import { claudeFromIntegration, modelOptions, type ModelsActions, type ModelsProps } from "./models-view"
import { whenAvailable } from "./retry"

const CLAUDE_AGENT = "claude-agent"

/** Everything the Models page shows, read from and written to the server's molly.models RPC. */
export function createModelsData() {
  const t = useLanguage().t
  const platform = usePlatform()
  const surface = useSettingsSurface()
  const { ctx } = useSettingsRpc()
  const { projects, directory, setPicked } = useProjectDirectory()
  const models = useModels()
  const integrations = useIntegrations(directory)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()

  const rpc = createMemo(() => ctx()?.sdk.api.rpc(MollyModels.Definition))

  // Without a project the call has no location of its own, and the server answers for its default one.
  const location = () => {
    const where = directory()

    return where ? { location: { directory: where } } : {}
  }

  const [view, { mutate, refetch: reload }] = createResource(
    () => {
      const client = rpc()

      return client ? { client, where: directory() } : undefined
    },
    (key) => whenAvailable(() => key.client.read({}, key.where ? { location: { directory: key.where } } : {})),
  )

  // The review's settings live in the git plugin (`molly.git`). A server without them answers an error, and the page then has no section.
  const gitRpc = createMemo(() => ctx()?.sdk.api.rpc(MollyGit.Definition))

  const [review, { mutate: setReview }] = createResource(
    () => {
      const client = gitRpc()

      return client ? { client, where: directory() } : undefined
    },
    (key) => key.client.reviewSettings({}, key.where ? { location: { directory: key.where } } : {}).catch(() => undefined),
  )

  const writeReview = async (patch: { enabled?: boolean; model?: string | null; maxCost?: number }) => {
    const client = gitRpc()

    if (!client || busy()) return
    setBusy(true)
    setError(undefined)

    try {
      setReview(await client.setReviewSettings(patch, location()))
    } catch (failure) {
      setError(t("quiet.models.error.write", { reason: messageOf(failure) }))
    } finally {
      setBusy(false)
    }
  }

  const write = async (call: (client: NonNullable<ReturnType<typeof rpc>>) => Promise<MollyModels.View>) => {
    const client = rpc()

    if (!client || busy()) return
    setBusy(true)
    setError(undefined)

    try {
      mutate(await call(client))
    } catch (failure) {
      // The server's own reason (a file that does not parse, a project cap above the user's) is the message.
      setError(t("quiet.models.error.write", { reason: messageOf(failure) }))
      void reload()
    } finally {
      setBusy(false)
    }
  }

  const connected = createMemo(() =>
    models.listed().map((item) => ({ value: `${item.provider.id}/${item.id}`, label: `${item.provider.id}/${item.id}` })),
  )

  const claude = createMemo(() => claudeFromIntegration(integrations.list().find((item) => item.id === CLAUDE_AGENT)))

  const canOpen = () => !!platform.openPath && ctx()?.isLocal === true

  const actions: ModelsActions = {
    setChatGPT: (role, id) => void write((client) => client.setChatGPT({ role, id }, location())),
    setRole: (layer, role, model) => void write((client) => client.setRole({ layer, role, model }, location())),
    setSlot: (slot, model) => void write((client) => client.setSlot({ slot, model }, location())),
    setRouting: (patch) => void write((client) => client.setRouting({ patch }, location())),
    setCap: (layer, scope, amount) => void write((client) => client.setCap({ layer, scope, amount }, location())),
    setProject: setPicked,
    connectOpenRouter: () => surface.replace(connectView(surface.view(), "openrouter")),
    openFile: (file) => {
      const current = settled(view)

      if (!current || !platform.openPath) return

      const path = {
        global: current.files.globalConfig,
        project: current.files.projectConfig,
        routing: current.files.routing,
        slots: current.files.slots,
        profiles: current.files.profiles,
        projectProfiles: current.files.projectProfiles,
      }[file]

      platform.openPath(path).catch((failure) => setError(t("quiet.models.error.write", { reason: messageOf(failure) })))
    },
  }

  // Getters, so the page reads the latest answer when it spreads this: one object, no remounting.
  const props: ModelsProps = {
    get review() {
      const current = review.latest

      return current ? { view: current, set: (patch: Parameters<typeof writeReview>[0]) => void writeReview(patch) } : undefined
    },
    get view() {
      return settled(view)!
    },
    get models() {
      return modelOptions(connected(), claude())
    },
    get claude() {
      return claude()
    },
    get busy() {
      return busy()
    },
    get canOpen() {
      return canOpen()
    },
    get projects() {
      return projects()
    },
    get project() {
      return directory() ?? ""
    },
    get error() {
      return error()
    },
    actions,
  }

  return {
    props,
    ready: () => !!settled(view),
    loading: () => view.loading && !settled(view),
    failure: () => (view.error ? reasonOf(t, view.error) : undefined),
    retry: () => void reload(),
  }
}
