import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { formatServerError } from "@/runtime/server/errors"
import { CONSOLE_INTEGRATION } from "./dialog-machine"
import type { ProviderConnectEffect, ProviderConnectEvent } from "./machine"

/** The effects a sign-in asks of the server and the platform; loading the methods, refreshing and completing belong to the screen. */
export type ProviderRunnerEffect = Exclude<ProviderConnectEffect, { type: "load" | "refresh" | "complete" }>

/**
 * Runs a sign-in's effects for one Location. The sign-in machine (`machine.ts`) decides what happens; this only calls the
 * server and the platform and reports back. The dialog and Settings, Providers both sign in through it.
 */
export function useProviderConnectRunner(location: { directory: string } | undefined) {
  const language = useLanguage()
  const platform = usePlatform()
  const serverSDK = useServerSDK()
  const data = useData()
  // The machine decides when polling stops; this only holds the timer.
  let pollTimer: ReturnType<typeof setTimeout> | undefined

  const run = (integrationID: string, effect: ProviderRunnerEffect, result: (event: ProviderConnectEvent) => void) => {
    const isConsole = integrationID === CONSOLE_INTEGRATION

    if (effect.type === "start") return start(effect, integrationID, result)

    if (effect.type === "open.browser") {
      void Promise.resolve()
        .then(() => {
          if (platform.openBrowser) return platform.openBrowser(effect.url)
          platform.openExternal(effect.url)

          return true
        })
        .catch(() => false)
        .then((opened) => result({ type: "browser.opened", attemptID: effect.attemptID, opened }))

      return
    }

    // Desktop opens the browser over IPC, which can hang; a launch that does not answer in time counts as failed, so
    // the form shows the link to open by hand.
    if (effect.type === "form.open.browser") {
      const timeout = Promise.withResolvers<boolean>()
      const timer = setTimeout(() => timeout.resolve(false), effect.timeoutMs)
      void Promise.race([
        Promise.try(() => {
          if (platform.openBrowser) return platform.openBrowser(effect.url)
          platform.openExternal(effect.url)

          return true
        }).catch(() => false),
        timeout.promise,
      ]).then((opened) => {
        clearTimeout(timer)
        result({ type: "form.browser.opened", attempt: effect.attempt, browser: effect.browser, opened })
      })

      return
    }

    if (effect.type === "poll") {
      clearTimeout(pollTimer)
      pollTimer = undefined

      if (!effect.delay) return poll(effect, integrationID, result)
      const interval = effect.signIn.kind === "command" ? 500 : isConsole ? 500 : 1_000
      pollTimer = setTimeout(() => poll(effect, integrationID, result), interval)

      return
    }

    if (effect.type === "poll.stop") {
      clearTimeout(pollTimer)
      pollTimer = undefined

      return
    }

    if (effect.type === "cancel") {
      const request = { integrationID, attemptID: effect.attemptID, location }

      const cancel: Promise<unknown> =
        effect.target === "command"
          ? serverSDK.api.integration.command.cancel(request)
          : serverSDK.api.integration.oauth.cancel(request)

      void cancel.catch(() => undefined)

      return
    }

    if (effect.type === "submit") {
      const request: Promise<unknown> =
        effect.signIn.kind === "key"
          ? serverSDK.api.integration.connect.key({ integrationID, location, key: effect.value, answer: effect.answer })
          : serverSDK.api.integration.oauth.complete({
              integrationID,
              attemptID: effect.signIn.authorization.attemptID,
              location,
              code: effect.value,
            })

      const fallback = effect.signIn.kind === "code" ? language.t("provider.connect.oauth.code.invalid") : undefined
      void request.then(
        () => result({ type: "submit.succeeded", attempt: effect.attempt }),
        (error) =>
          result({
            type: "submit.failed",
            attempt: effect.attempt,
            error: formatServerError(error, language.t, fallback),
          }),
      )

      return
    }

    if (effect.type === "paste") {
      void serverSDK.api.integration.oauth
        .complete({ integrationID, attemptID: effect.signIn.authorization.attemptID, location, code: effect.value })
        .then(
          () => result({ type: "paste.accepted", attempt: effect.attempt }),
          (error) =>
            result({ type: "paste.rejected", attempt: effect.attempt, error: formatServerError(error, language.t) }),
        )

      return
    }

    void sync()
  }

  const start = (
    effect: Extract<ProviderConnectEffect, { type: "start" }>,
    integrationID: string,
    result: (event: ProviderConnectEvent) => void,
  ) => {
    const isConsole = integrationID === CONSOLE_INTEGRATION
    const failed = (error: string) => result({ type: "start.failed", attempt: effect.attempt, error })

    if (effect.method.type === "command") {
      void serverSDK.api.integration.command.connect({ integrationID, methodID: effect.method.id, location }).then(
        (response) => result({ type: "command.started", attempt: effect.attempt, command: response.data }),
        (error) => failed(formatServerError(error, language.t)),
      )

      return
    }

    const input = { integrationID, methodID: effect.method.id, answer: effect.answer, location }

    if (effect.method.type === "external") {
      void serverSDK.api.integration.connect.external(input).then(
        () => result({ type: "external.saved", attempt: effect.attempt }),
        (error) => failed(formatServerError(error, language.t)),
      )

      return
    }

    void serverSDK.api.integration.oauth.connect(input).then(
      (response) => {
        if (!isConsole || platform.platform !== "desktop")
          return result({ type: "oauth.started", attempt: effect.attempt, authorization: response.data })
        const url = new URL(response.data.url)
        url.searchParams.set("client_id", "opencode-desktop")
        // Lets the Console return link focus the window that started the sign-in.
        url.searchParams.set("return_window", platform.windowID)
        result({ type: "oauth.started", attempt: effect.attempt, authorization: { ...response.data, url: url.href } })
      },
      (error) =>
        failed(isConsole ? language.t("provider.connect.console.startFailed") : formatServerError(error, language.t)),
    )
  }

  const poll = (
    effect: Extract<ProviderConnectEffect, { type: "poll" }>,
    integrationID: string,
    result: (event: ProviderConnectEvent) => void,
  ) => {
    const isConsole = integrationID === CONSOLE_INTEGRATION

    const polled = (outcome: Extract<ProviderConnectEvent, { type: "polled" }>["outcome"]) =>
      result({ type: "polled", attempt: effect.attempt, outcome })

    if (effect.signIn.kind === "command") {
      void serverSDK.api.integration.command
        .status({ integrationID, attemptID: effect.signIn.command.attemptID, location })
        .then(
          (response) => {
            const status = response.data

            if (status.status === "pending") return polled({ status: "pending", output: status.message ?? "" })

            if (status.status === "complete") return polled({ status: "complete" })

            polled({
              status: "failed",
              error: status.status === "failed" ? status.message : language.t("provider.connect.command.expired"),
            })
          },
          (error) => polled({ status: "failed", error: formatServerError(error, language.t) }),
        )

      return
    }

    void serverSDK.api.integration.oauth
      .status({ integrationID, attemptID: effect.signIn.authorization.attemptID, location })
      .then(
        (response) => {
          const status = response.data

          if (status.status === "pending") return polled({ status: "pending" })

          if (status.status === "complete") return polled({ status: "complete" })

          if (status.status === "expired")
            return polled({
              status: "failed",
              error: language.t(isConsole ? "provider.connect.console.expired" : "provider.connect.oauth.expired"),
            })

          polled({
            status: "failed",
            error:
              isConsole && status.message.includes("expired_token")
                ? language.t("provider.connect.console.expired")
                : isConsole && status.message.includes("access_denied")
                  ? language.t("provider.connect.console.denied")
                  : status.message,
          })
        },
        (error) =>
          polled({
            status: "unreachable",
            error: isConsole
              ? language.t("provider.connect.console.statusFailed")
              : formatServerError(error, language.t),
          }),
      )
  }

  const sync = () => {
    data.location.integration.invalidate(location)
    data.location.provider.invalidate(location)
    data.location.model.invalidate(location)

    return Promise.all([
      data.location.integration.sync(location),
      data.location.provider.sync(location),
      data.location.model.sync(location),
    ])
      .then(() => true)
      .catch(() => false)
  }

  return { run, sync }
}
