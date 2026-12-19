import { createMemo, createSignal } from "solid-js"
import { displayName } from "@opencode/ui/project-avatar"
import { useLanguage } from "@/runtime/i18n/language"
import { useDirectoryPicker } from "@/workspaces/selection/picker"
import { useProviderAccountActions } from "@/settings/providers/account-actions"
import { messageOf, useSettingsRpc } from "../settings/data"
import { createProvidersData } from "../settings/providers-data"
import type { FolderRow } from "./steps"
import { CLAUDE_AGENT, OPENROUTER, claudeStatus, openRouterAnswer, openRouterStatus } from "./view"

/**
 * What the models step shows and does, on the server's integrations (inside the data scope of the server, as the Providers
 * page is). "Check again" asks the server to look at Claude Code's sign-in: when Claude Agent has not been chosen yet it is
 * chosen now (which only records the choice and makes the server check; the login itself stays with Claude Code), else the
 * lists are read again. The status is whatever the server then says about the provider.
 */
export function createModelsStepData() {
  const providers = createProvidersData()
  const accounts = useProviderAccountActions(() => undefined)
  const [checking, setChecking] = createSignal(false)

  const claude = createMemo(() => claudeStatus(providers.props().view))
  const openrouter = createMemo(() => openRouterStatus(providers.props().view))

  const check = async () => {
    if (checking()) return

    setChecking(true)

    try {
      const { view, actions } = providers.props()
      const line = view.available.find((item) => item.id === CLAUDE_AGENT)

      const login = line?.ways.find((way) => way.type === "external")

      if (line && login) await actions.connectExternal(line.id, login.methodID)
      else await accounts.refresh()
    } catch {
      // A failed read leaves the status as it was; the list below shows the server's own error for a connect.
    } finally {
      setChecking(false)
    }
  }

  // The key goes to the server and nowhere else; the page keeps it only in the field until this resolves.
  const saveKey = async (key: string) => {
    const status = openrouter()

    if (status.type !== "key") return false

    return providers.props().actions.connectKey(OPENROUTER, key.trim(), openRouterAnswer(status.fields))
  }

  return {
    ready: providers.ready,
    providers: providers.props,
    claude,
    openrouter,
    get savingKey() {
      return providers.props().busy === OPENROUTER
    },
    get keyError() {
      const failure = providers.props().error

      return failure?.id === OPENROUTER ? failure.message : undefined
    },
    saveKey,
    get checking() {
      return checking() || !!providers.props().busy
    },
    check: () => void check(),
  }
}

/** The projects the server has for this window, and a way to add folders to them without opening a session. */
export function createFoldersStepData() {
  const t = useLanguage().t
  const { surface, ctx } = useSettingsRpc()
  const pick = useDirectoryPicker()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()

  const folders = createMemo((): FolderRow[] =>
    (ctx()?.projects.used() ?? []).map((project) => ({ key: project.id, name: displayName(project), path: project.worktree })),
  )

  const add = () => {
    const server = surface.server()?.connection
    const entry = ctx()

    if (!server || !entry || busy()) return

    setError(undefined)

    pick({
      server,
      title: t("quiet.onboarding.folders.pick"),
      multiple: true,
      onSelect: (result) => {
        const directories = result === null ? [] : Array.isArray(result) ? result : [result]

        if (directories.length === 0) return

        setBusy(true)

        // Registering a folder's project is all it takes: no session is opened. The window toasts a failure itself.
        void Promise.all(directories.map((directory) => entry.projects.add(directory)))
          .catch((failure) => setError(messageOf(failure)))
          .finally(() => setBusy(false))
      },
    })
  }

  return {
    get folders() {
      return folders()
    },
    get canAdd() {
      return !!surface.server()?.connection && !!ctx()
    },
    get busy() {
      return busy()
    },
    get error() {
      return error()
    },
    add,
  }
}
