import { createSignal, onCleanup } from "solid-js"
import { useChatGPTWelcomeSeen } from "@/providers/connect/chatgpt-welcome-seen"
import { isChatGPTPlanSignIn } from "@/providers/connect/dialog-machine"
import { selectProviderConnectView, type ProviderConnectView } from "@/providers/connect/machine"
import { authServerName } from "@/providers/connect/remote"
import { useProviderConnectRunner } from "@/providers/connect/runner"
import { useIntegrations } from "@/providers/catalog/integrations"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import { useProviderAccountActions } from "@/settings/providers/account-actions"
import { createSignInFlow } from "./providers-sign-in-flow"

/** The sign-in Settings, Providers is in the middle of: the provider and the step the connect machine is on. */
export type ProviderSignInState = { readonly id: string; readonly view: ProviderConnectView }

/**
 * The browser and device sign-ins of the page, one at a time. It lives with the page rather than with a provider's row,
 * which leaves the list as soon as the server reports the connection. Leaving the page cancels the attempt.
 */
export function createProviderSignIn() {
  const language = useLanguage()
  const platform = usePlatform()
  const sdk = useServerSDK()
  const integrations = useIntegrations(() => undefined)
  const accounts = useProviderAccountActions(() => undefined)
  const runner = useProviderConnectRunner(undefined)
  const claimWelcome = useChatGPTWelcomeSeen()
  const [current, setCurrent] = createSignal<ProviderSignInState>()
  const [welcome, setWelcome] = createSignal(false)
  let flow: ReturnType<typeof createSignInFlow> | undefined
  // Only the newest sign-in draws the page; an older one still finishes its cancel.
  let generation = 0

  const cancel = () => {
    generation += 1
    flow?.cancel()
    flow = undefined
    setCurrent(undefined)
  }

  /** False when there is nothing to start: the provider or its method is gone. */
  const start = (id: string, methodID: string) => {
    cancel()
    const integration = integrations.list().find((item) => item.id === id)

    if (!integration) return false
    const mine = generation

    flow = createSignInFlow({
      integration,
      methodID,
      onChange: (state) => {
        if (mine === generation) setCurrent({ id, view: selectProviderConnectView(state) })
      },
      onComplete: (method) => {
        if (mine !== generation) return
        flow = undefined
        setCurrent(undefined)

        if (!isChatGPTPlanSignIn(id, method)) return
        void claimWelcome().then(setWelcome)
      },
      run: (effect, result) => {
        if (effect.type !== "refresh") return runner.run(id, effect, result)

        void accounts.refresh().then(
          () => result({ type: "refresh.succeeded", attempt: effect.attempt }),
          (error) =>
            result({ type: "refresh.failed", attempt: effect.attempt, error: formatServerError(error, language.t) }),
        )
      },
    })

    return !!flow
  }

  onCleanup(cancel)

  return {
    current,
    welcome,
    start,
    cancel,
    send: (event: Parameters<NonNullable<typeof flow>["send"]>[0]) => flow?.send(event),
    closeWelcome: () => setWelcome(false),
    /** A server elsewhere cannot be reached by this computer's browser, so pasting the redirect URL starts open. */
    remote: () => authServerName(sdk.server) !== undefined,
    openLink: (url: string) => platform.openExternal(url),
    copy: (text: string) =>
      Promise.resolve()
        .then(() =>
          platform.writeClipboardText ? platform.writeClipboardText(text) : navigator.clipboard.writeText(text),
        )
        .then(() => true)
        .catch(() => false),
  }
}
