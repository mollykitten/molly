import { Component, createEffect, createSignal, on, onCleanup, Show, untrack } from "solid-js"
import { Predicate } from "effect"
import { usePlatform } from "@/runtime/platform/platform"
import { useLanguage } from "@/runtime/i18n/language"
import { writeClipboard } from "@/quiet/notice/clipboard"
import { QuietNotice, QuietNoticeScreen } from "@/quiet/notice/notice"
import { crashReport } from "@/quiet/notice/report"
import { errorDescriptionKey, errorStatus } from "./description"
import {
  INITIAL_ERROR_PAGE_STATE,
  selectActionError,
  selectExportDisabled,
  transitionErrorPage,
  type ErrorPageEffect,
  type ErrorPageEvent,
} from "./machine"

type InitError = {
  name: unknown
  data: object
}

type Translator = ReturnType<typeof useLanguage>["t"]

const CHAIN_SEPARATOR = "\n" + "─".repeat(40) + "\n"

function isIssue(value: unknown): value is { message: string; path: string[] } {
  return (
    Predicate.hasProperty(value, "message") &&
    Predicate.hasProperty(value, "path") &&
    Predicate.isString(value.message) &&
    Array.isArray(value.path) &&
    value.path.every(Predicate.isString)
  )
}

function isInitError(value: unknown): value is InitError {
  return (
    Predicate.hasProperty(value, "name") &&
    Predicate.hasProperty(value, "data") &&
    Predicate.isObjectKeyword(value.data) &&
    !Predicate.isFunction(value.data)
  )
}

/** A field of an init error's payload when `is` accepts it. */
function read<T>(error: InitError, key: string, is: (value: unknown) => value is T) {
  const value = Predicate.hasProperty(error.data, key) ? error.data[key] : undefined

  return is(value) ? value : undefined
}

function safeJson(cause: unknown, circular: string): string {
  const seen = new WeakSet<object>()

  const json = JSON.stringify(
    cause,
    (_key, val) => {
      if (Predicate.isBigInt(val)) return val.toString()

      if (Predicate.isObjectKeyword(val) && !Predicate.isFunction(val)) {
        if (seen.has(val)) return circular
        seen.add(val)
      }

      return val
    },
    2,
  )

  return json ?? String(cause)
}

function formatInitError(error: InitError, t: Translator): string {
  const json = (cause: unknown) => safeJson(cause, t("error.page.circular"))

  // The field as text: the string itself, else its JSON.
  const shown = (key: string) => read(error, key, Predicate.isString) ?? json(read(error, key, Predicate.isUnknown))

  switch (error.name) {
    case "MCPFailed": {
      const name = read(error, "name", Predicate.isString) ?? ""

      return t("error.chain.mcpFailed", { name })
    }

    case "ProviderAuthError": {
      const providerID = read(error, "providerID", Predicate.isString) ?? t("common.unknown")

      return t("error.chain.providerAuthFailed", { provider: providerID, message: shown("message") })
    }

    case "APIError": {
      const message = read(error, "message", Predicate.isString) ?? t("error.chain.apiError")
      const lines: string[] = [message]
      const statusCode = read(error, "statusCode", Predicate.isNumber)
      const retryable = read(error, "isRetryable", Predicate.isBoolean)
      const responseBody = read(error, "responseBody", Predicate.isString)

      if (statusCode !== undefined) {
        lines.push(t("error.chain.status", { status: statusCode }))
      }

      if (retryable !== undefined) {
        lines.push(t("error.chain.retryable", { retryable }))
      }

      if (responseBody) {
        lines.push(t("error.chain.responseBody", { body: responseBody }))
      }

      return lines.join("\n")
    }

    case "ProviderModelNotFoundError": {
      const suggestions = read(error, "suggestions", Array.isArray)

      const suggestionsLine = suggestions?.length
        ? [t("error.chain.didYouMean", { suggestions: suggestions.join(", ") })]
        : []

      return [
        t("error.chain.modelNotFound", {
          provider: read(error, "providerID", Predicate.isString) ?? "",
          model: read(error, "modelID", Predicate.isString) ?? "",
        }),
        ...suggestionsLine,
        t("error.chain.checkConfig"),
      ].join("\n")
    }

    case "ProviderInitError": {
      const providerID = read(error, "providerID", Predicate.isString) ?? t("common.unknown")

      return t("error.chain.providerInitFailed", { provider: providerID })
    }

    case "ConfigJsonError": {
      const path = shown("path")
      const message = read(error, "message", Predicate.isString) ?? ""

      if (message) return t("error.chain.configJsonInvalidWithMessage", { path, message })

      return t("error.chain.configJsonInvalid", { path })
    }

    case "ConfigDirectoryTypoError":
      return t("error.chain.configDirectoryTypo", {
        dir: shown("dir"),
        path: shown("path"),
        suggestion: shown("suggestion"),
      })

    case "ConfigFrontmatterError":
      return t("error.chain.configFrontmatterError", { path: shown("path"), message: shown("message") })

    case "ConfigInvalidError": {
      const issues = (read(error, "issues", Array.isArray) ?? [])
        .filter(isIssue)
        .map((issue) => "↳ " + issue.message + " " + issue.path.join("."))

      const message = read(error, "message", Predicate.isString) ?? ""
      const path = shown("path")

      const line = message
        ? t("error.chain.configInvalidWithMessage", { path, message })
        : t("error.chain.configInvalid", { path })

      return [line, ...issues].join("\n")
    }

    default:
      return read(error, "message", Predicate.isString) ?? json(error.data)
  }
}

function formatErrorChain(cause: unknown, t: Translator, depth = 0, parentMessage?: string): string {
  if (!cause) return t("error.chain.unknown")

  if (isInitError(cause)) {
    const message = formatInitError(cause, t)

    if (depth > 0 && parentMessage === message) return ""

    const indent = depth > 0 ? `\n${CHAIN_SEPARATOR}${t("error.chain.causedBy")}\n` : ""

    return indent + `${cause.name}\n${message}`
  }

  if (cause instanceof Error) {
    const isDuplicate = depth > 0 && parentMessage === cause.message
    const parts: string[] = []
    const indent = depth > 0 ? `\n${CHAIN_SEPARATOR}${t("error.chain.causedBy")}\n` : ""

    const header = `${cause.name}${cause.message ? `: ${cause.message}` : ""}`
    const stack = cause.stack?.trim()

    if (stack) {
      const startsWithHeader = stack.startsWith(header)

      if (isDuplicate && startsWithHeader) {
        const trace = stack.split("\n").slice(1).join("\n").trim()

        if (trace) {
          parts.push(indent + trace)
        }
      }

      if (isDuplicate && !startsWithHeader) {
        parts.push(indent + stack)
      }

      if (!isDuplicate && startsWithHeader) {
        parts.push(indent + stack)
      }

      if (!isDuplicate && !startsWithHeader) {
        parts.push(indent + `${header}\n${stack}`)
      }
    }

    if (!stack && !isDuplicate) {
      parts.push(indent + header)
    }

    if (cause.cause) {
      const causeResult = formatErrorChain(cause.cause, t, depth + 1, cause.message)

      if (causeResult) {
        parts.push(causeResult)
      }
    }

    return parts.join("\n\n")
  }

  if (Predicate.isString(cause)) {
    if (depth > 0 && parentMessage === cause) return ""

    const indent = depth > 0 ? `\n${CHAIN_SEPARATOR}${t("error.chain.causedBy")}\n` : ""

    return indent + cause
  }

  const indent = depth > 0 ? `\n${CHAIN_SEPARATOR}${t("error.chain.causedBy")}\n` : ""

  return indent + safeJson(cause, t("error.page.circular"))
}

function formatError(cause: unknown, t: Translator): string {
  return formatErrorChain(cause, t, 0)
}

interface ErrorPageProps {
  error: unknown
  /** Inside the Quiet shell's page rather than in place of the whole window. */
  inline?: boolean
}

/**
 * The crash screen: one sentence on what happened, Restart, and a report the user can copy (tokens, keys and the
 * home folder removed, see `quiet/notice/report.ts`). The crash is recorded in the main-process log either way.
 */
export const ErrorPage: Component<ErrorPageProps> = (props) => {
  const platform = usePlatform()
  const language = useLanguage()
  const formattedError = () => formatError(props.error, language.t)
  const status = () => errorStatus(props.error)
  const [pageState, setPageState] = createSignal(INITIAL_ERROR_PAGE_STATE)
  const [copied, setCopied] = createSignal<"idle" | "copied" | "failed">("idle")
  // The crash record in flight, which Export Logs waits for instead of recording the crash twice.
  let recording: Promise<boolean> | undefined
  const timers = new Set<ReturnType<typeof setTimeout>>()

  const dispatch = (event: ErrorPageEvent) => {
    const previous = untrack(pageState)
    const next = transitionErrorPage(previous, event)

    if (next.state !== previous) setPageState(next.state)
    next.effects.forEach(run)
  }

  function run(effect: ErrorPageEffect) {
    if (effect.type === "fatal.record") {
      const attempt = effect.attempt
      void record(attempt)
      later(effect.timeoutMs, () => dispatch({ type: "fatal.settled", attempt, recorded: false }))

      return
    }

    // The Quiet crash page has no update buttons and Molly sends no reports to a service, so the page never asks for these.
    if (effect.type !== "logs.export") return

    const attempt = effect.attempt
    const recorded = effect.recordFirst ? (recording ?? record(effect.fatalAttempt)) : Promise.resolve(true)

    // A crash that cannot be recorded still leaves the logs to export; the native save dialog has no time limit.
    void within(recorded, effect.recordTimeoutMs)
      .then(() => platform.exportDebugLogs?.())
      .then(
        () => dispatch({ type: "action.succeeded", attempt }),
        (cause) => dispatch({ type: "action.failed", attempt, error: formatError(cause, language.t) }),
      )
  }

  function record(attempt: number) {
    const pending = Promise.try(() =>
      platform.recordFatalRendererError?.({
        error: formattedError(),
        url: location.href,
        version: platform.version,
        platform: platform.platform,
        os: platform.os,
      }),
    ).then(
      () => true,
      () => false,
    )

    recording = pending
    void pending.then((recorded) => {
      if (recording === pending) recording = undefined
      dispatch({ type: "fatal.settled", attempt, recorded })
    })

    return pending
  }

  function later(ms: number, fn: () => void) {
    const timer = setTimeout(() => {
      timers.delete(timer)
      fn()
    }, ms)

    timers.add(timer)
  }

  function within(promise: Promise<unknown>, ms: number) {
    return new Promise<void>((resolve) => {
      later(ms, resolve)
      void promise.then(() => resolve())
    })
  }

  createEffect(
    on(
      () => props.error,
      () => dispatch({ type: "error.presented" }),
    ),
  )

  onCleanup(() => {
    timers.forEach(clearTimeout)
    dispatch({ type: "disposed" })
  })

  const report = () =>
    crashReport({
      error: formattedError(),
      version: platform.version,
      platform: platform.platform,
      os: platform.os,
      address: location.href,
      status: status(),
    })

  const copy = async () => {
    const written = await writeClipboard(report())

    setCopied(written ? "copied" : "failed")
    later(2000, () => setCopied("idle"))
  }

  const startup = () => errorDescriptionKey(props.error) === "error.page.description.localServerStartup"

  const title = () => language.t(startup() ? "quiet.error.startup.title" : "quiet.error.title")

  const body = () => {
    if (startup()) return language.t("quiet.error.startup.body")
    const code = status()

    return code ? language.t("quiet.error.status.body", { status: code }) : language.t("quiet.error.body")
  }

  const copyLabels = { idle: "quiet.error.copy", copied: "quiet.error.copied", failed: "quiet.error.copyFailed" } as const

  const copyLabel = () => language.t(copyLabels[copied()])

  const notice = () => (
      <QuietNotice
        state="crash"
        title={title()}
        body={body()}
        actions={[
          {
            label: language.t(platform.platform === "web" ? "quiet.error.reload" : "quiet.error.restart"),
            kind: "primary",
            onSelect: () => void platform.restart(),
          },
          { label: copyLabel(), onSelect: () => void copy() },
          ...(platform.platform === "desktop" && platform.exportDebugLogs
            ? [
                {
                  label: language.t("quiet.error.exportLogs"),
                  kind: "text" as const,
                  disabled: selectExportDisabled(pageState()),
                  onSelect: () => dispatch({ type: "export.clicked", available: !!platform.exportDebugLogs }),
                },
              ]
            : []),
        ]}
        footnote={
          selectActionError(pageState()) ??
          (platform.version ? language.t("quiet.error.version", { version: platform.version }) : undefined)
        }
        details={{ label: language.t("quiet.error.details"), note: language.t("quiet.error.redacted"), text: report() }}
      />
  )

  return (
    <Show when={props.inline} fallback={<QuietNoticeScreen>{notice()}</QuietNoticeScreen>}>
      {notice()}
    </Show>
  )
}
