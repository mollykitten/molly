import { createEffect, createMemo, createResource, createSignal, onCleanup } from "solid-js"
import { isRpcError } from "@opencode/client/promise"
import { MollyExtensions } from "@opencode/schema/molly-extensions"
import { useMcpController } from "@/providers/connect/mcp"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useServerSDK } from "@/runtime/server/client"
import { messageOf, reasonOf, settled, useProjectDirectory, useSettingsRpc } from "./data"
import { mcpLines, pluginLines, type ServerPlugin } from "./extensions-view"
import { whenAvailable } from "./retry"
import type { ExtensionsActions, ExtensionsProps } from "./extensions"

/**
 * Everything the Extensions page shows and does: the `molly.extensions` RPC for MCP servers, skills and the switches, and
 * the server's own plugin list. The project is the one picked at the top of the page, as on Safety. A secret typed into
 * the add form goes from the form to the call and is not kept anywhere else: not in a store, not in the address, not in a
 * message.
 */
export function createExtensionsData() {
  const t = useLanguage().t
  const platform = usePlatform()
  const sdk = useServerSDK()
  const { ctx } = useSettingsRpc()
  const rpc = createMemo(() => ctx()?.sdk.api.rpc(MollyExtensions.Definition))
  const { projects, directory, setPicked } = useProjectDirectory()
  const mcp = useMcpController(directory)
  const [busy, setBusy] = createSignal<string>()
  const [error, setError] = createSignal<{ id: string; message: string }>()
  // The card of the extension being reviewed: what differs from the content that was approved.
  const [review, setReview] = createSignal<MollyExtensions.IntegrityReview>()

  const location = () => {
    const where = directory()

    return where ? { location: { directory: where } } : {}
  }

  const [overview, { mutate, refetch: reload }] = createResource(
    () => {
      const client = rpc()

      return client ? { client, where: directory() } : undefined
    },
    (key) => whenAvailable(() => key.client.overview({}, key.where ? { location: { directory: key.where } } : {})),
  )

  // The server's list leaves out a plugin that is switched off, and its own state changes when plugins load.
  const [plugins, { refetch: reloadPlugins }] = createResource(
    () => sdk.scope,
    async (): Promise<readonly ServerPlugin[]> => {
      // SAFETY: `ServerPlugin` is the part of the server's `Plugin.Info` this page reads (id, source, state), in the same shapes.
      return (await sdk.api.plugin.list(undefined)).data as readonly ServerPlugin[]
    },
  )

  onCleanup(sdk.event.on("plugin.updated", () => void reloadPlugins()))

  // A server that was just added or restarted is still connecting when the call returns; look again until it settles.
  createEffect(() => {
    if (!settled(overview)?.mcp.some((server) => server.state === "pending")) return
    const timer = setTimeout(() => void reload(), 1200)

    onCleanup(() => clearTimeout(timer))
  })

  // MCP servers connect and fail on their own time; look again when the window comes back to the foreground.
  const refresh = () => document.visibilityState === "visible" && void reload()
  document.addEventListener("visibilitychange", refresh)
  onCleanup(() => document.removeEventListener("visibilitychange", refresh))

  const write = async (
    id: string,
    call: (client: NonNullable<ReturnType<typeof rpc>>) => Promise<MollyExtensions.Overview>,
    staleMessage = t("quiet.extensions.error.stale"),
  ) => {
    const client = rpc()

    if (!client || busy()) return false
    setBusy(id)
    setError(undefined)

    try {
      mutate(await call(client))
      void reloadPlugins()

      return true
    } catch (failure) {
      const stale = isRpcError(failure) && failure.type === "stale"
      // A server that was saved but could not be approved is on disk and held: look again, and say why.
      const held = isRpcError(failure) && failure.type === "blocked"

      setError({ id, message: stale ? staleMessage : held ? t("quiet.extensions.error.held") : messageOf(failure) })

      if (stale || held) void reload()

      return false
    } finally {
      setBusy(undefined)
    }
  }

  const reviewIntegrity = async (kind: MollyExtensions.IntegrityKind, id: string, keepError = false) => {
    const client = rpc()

    if (!client || busy()) return
    setBusy(`integrity:${kind}:${id}`)

    if (!keepError) setError(undefined)

    try {
      setReview(await client.integrityReview({ kind, id }, location()))
    } catch (failure) {
      setError({ id: `integrity:${kind}:${id}`, message: messageOf(failure) })
    } finally {
      setBusy(undefined)
    }
  }

  const canOpen = () => !!platform.openPath && ctx()?.isLocal === true

  const actions: ExtensionsActions = {
    saveServer: (name, server) => write(`mcp:${name}`, (client) => client.mcpSave({ name, server }, location())),
    removeServer: (name) => void write(`mcp:${name}`, (client) => client.mcpRemove({ name }, location())),
    setServerEnabled: (name, enabled) =>
      void write(`mcp:${name}`, (client) => client.mcpSetEnabled({ name, enabled }, location())),
    restartServer: (name) => void write(`mcp:${name}`, (client) => client.mcpRestart({ name }, location())),
    // The core's own sign-in: the integration's OAuth flow, with its dialog. The page looks again once it is done.
    signIn: (name) => {
      setError(undefined)
      void mcp
        .controller()
        .toggle(name, true, "needs_auth")
        .then(() => reload())
        .catch((failure) => setError({ id: `mcp:${name}`, message: messageOf(failure) }))
    },
    startOver: (file) => void write(`store:${file}`, (client) => client.repairStore({ file }, location())),
    approveProject: (hash) => void write("approval", (client) => client.approveProject({ hash }, location())),
    reviewIntegrity: (kind, id) => void reviewIntegrity(kind, id),
    closeReview: () => {
      setReview(undefined)
      setError(undefined)
    },
    // The digest that comes back is the one the card showed: a file edited again since is refused, and the card is read again.
    approveIntegrity: (shown) =>
      void write(
        `integrity:${shown.kind}:${shown.id}`,
        (client) => client.integrityApprove({ kind: shown.kind, id: shown.id, digest: shown.digest }, location()),
        t("quiet.extensions.integrity.stale"),
      ).then((done) => {
        if (done) setReview(undefined)
        else void reviewIntegrity(shown.kind, shown.id, true)
      }),
    setPluginEnabled: (id, enabled) =>
      void write(`plugin:${id}`, (client) => client.pluginSetEnabled({ id, enabled }, location())),
    setSkillEnabled: (id, enabled) =>
      void write(`skill:${id}`, (client) => client.skillSetEnabled({ id, enabled }, location())),
    setProject: setPicked,
    openFile: (file) => {
      if (platform.openPath) platform.openPath(file).catch((failure) => setError({ id: `file:${file}`, message: messageOf(failure) }))
    },
    clearError: () => setError(undefined),
  }

  const props = (): ExtensionsProps => {
    const current = settled(overview)!

    return {
      directory: current.directory,
      projects: projects(),
      project: directory() ?? "",
      mcp: mcpLines(current.mcp),
      approval: current.approval,
      problems: current.problems,
      plugins: pluginLines(settled(plugins) ?? [], current.pluginsOff, current.pluginsLocked),
      skills: current.skills,
      integrity: current.integrity,
      review: review(),
      busy: busy(),
      error: error(),
      canOpen: canOpen(),
      actions,
    }
  }

  return {
    props,
    ready: () => !!settled(overview),
    loading: () => overview.loading && !settled(overview),
    failure: () => (overview.error ? reasonOf(t, overview.error) : undefined),
    retry: () => void reload(),
  }
}


