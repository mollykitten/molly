import type { IntegrationInfo } from "@opencode/client/promise"
import {
  connectMethods,
  startProviderConnect,
  transitionProviderConnect,
  type ProviderConnectEvent,
  type ProviderConnectMethod,
  type ProviderConnectState,
} from "@/providers/connect/machine"
import type { ProviderRunnerEffect } from "@/providers/connect/runner"

export type SignInEffect = ProviderRunnerEffect | { readonly type: "refresh"; readonly attempt: number }

/**
 * One sign-in of Settings, Providers: the connect machine with its effects handed to the caller. A flow that was
 * cancelled stays alive for the answers still on their way, so a server attempt that opens late is closed again.
 * There is no flow for a method the integration no longer has.
 */
export function createSignInFlow(input: {
  integration: IntegrationInfo
  methodID: string
  run: (effect: SignInEffect, result: (event: ProviderConnectEvent) => void) => void
  onChange: (state: ProviderConnectState) => void
  onComplete: (method: ProviderConnectMethod) => void
}) {
  const methods = connectMethods(input.integration)
  const index = methods.findIndex((method) => method.type !== "key" && method.id === input.methodID)

  // Without the method the machine would stay on its choice, which this page draws as work in progress.
  if (index === -1) return undefined

  let state = startProviderConnect().state

  const send = (event: ProviderConnectEvent) => {
    const next = transitionProviderConnect(state, event)
    const changed = next.state !== state
    state = next.state

    if (changed) input.onChange(state)

    for (const effect of next.effects) {
      if (effect.type === "complete") input.onComplete(effect.method)
      else if (effect.type !== "load") input.run(effect, send)
    }
  }

  // The page already holds the integration, so the machine starts from it instead of loading it again.
  send({ type: "integration.loaded", attempt: 0, catalog: { integration: input.integration, methods }, manual: true })
  send({ type: "method.selected", index })

  return { send, cancel: () => send({ type: "disposed" }) }
}
