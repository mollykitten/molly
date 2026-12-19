import { createMemo, createSignal } from "solid-js"
import { useIntegrations } from "@/providers/catalog/integrations"
import { useProviders } from "@/providers/catalog/providers"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import { providerAccounts } from "@/settings/providers/accounts"
import { useProviderAccountActions } from "@/settings/providers/account-actions"
import { createProviderSignIn } from "./providers-sign-in"
import { providersView } from "./providers-view"
import type { ProvidersActions, ProvidersProps } from "./providers"

/**
 * Everything the Providers page shows and does, on the server's integrations. The providers belong to the server, not to
 * a project, so every call is for the server's default location.
 */
export function createProvidersData() {
  const t = useLanguage().t
  const sdk = useServerSDK()
  const providers = useProviders(() => undefined)
  const integrations = useIntegrations(() => undefined)
  const accounts = useProviderAccountActions(() => undefined)
  const [busy, setBusy] = createSignal<string>()
  const [error, setError] = createSignal<{ id: string; message: string }>()
  const signIn = createProviderSignIn()

  const view = createMemo(() =>
    providersView({
      integrations: integrations.list(),
      models: new Map(Array.from(providers.all(), ([id, provider]) => [id, Object.keys(provider.models).length])),
    }),
  )

  // One call at a time: a key being saved must not race a disconnect on the same list.
  const run = async <T>(id: string, call: () => Promise<T>) => {
    if (busy()) return false
    setBusy(id)
    setError(undefined)

    try {
      await call()
      await accounts.refresh().catch(() => undefined)

      return true
    } catch (failure) {
      setError({ id, message: formatServerError(failure, t) })

      return false
    } finally {
      setBusy(undefined)
    }
  }

  const actions: ProvidersActions = {
    startSignIn: signIn.start,
    signInInput: signIn.send,
    cancelSignIn: signIn.cancel,
    closeWelcome: signIn.closeWelcome,
    openLink: signIn.openLink,
    copy: signIn.copy,
    connectKey: (id, key, answer) =>
      run(id, () => sdk.api.integration.connect.key({ integrationID: id, key, answer })),
    connectExternal: (id, methodID) =>
      run(id, () => sdk.api.integration.connect.external({ integrationID: id, methodID, answer: {} })),
    disconnect: async (id, accountID) => {
      const integration = integrations.list().find((item) => item.id === id)
      const list = providerAccounts(integration)
      const account = list.find((item) => item.id === accountID)

      if (!integration || !account || busy()) return
      setBusy(accountID)
      setError(undefined)

      // The action toasts its own failure and success, and refreshes the catalogs.
      try {
        await accounts.remove({ integrationID: id, provider: integration.name, account, final: list.length === 1 })
      } finally {
        setBusy(undefined)
      }
    },
  }

  const props = (): ProvidersProps => ({
    view: view(),
    busy: busy(),
    error: error(),
    signIn: signIn.current(),
    welcome: signIn.welcome(),
    remote: signIn.remote(),
    actions,
  })

  return { ready: () => integrations.ready() && providers.ready(), props }
}
