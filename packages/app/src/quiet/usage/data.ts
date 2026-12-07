import { createEffect, createMemo, createSignal, onCleanup, type Accessor } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useServer } from "@/runtime/server/current"
import { messageOf, useSettingsRpc } from "../settings/data"
import { whenAvailable } from "../settings/retry"
import { usageClient, type UsageApi, type UsageRow, type UsageState } from "./client"
import type { Translate } from "./view"

/** How often the meters are read again while a screen that shows them is open. The key's endpoint is asked at most once a minute on the server. */
export const POLL_MS = 60_000

/** The same for the warnings, which watch with no screen open: slow enough that a connected key is asked every few minutes, not every minute. */
export const BACKGROUND_POLL_MS = 5 * 60_000

type Entry = { readonly sdk: { readonly api: unknown } }

/**
 * The state of every meter of the server `ctx` names, kept fresh: read when the screen opens, again when the server says a
 * meter moved, and every minute (so a countdown and a reset are not stale). `now` is the window's clock, moved on the same beat.
 */
export function createUsage(ctx: Accessor<Entry | undefined>, pollMs: number = POLL_MS) {
  const [state, setState] = createSignal<UsageState>()
  const [failure, setFailure] = createSignal<string>()
  const [now, setNow] = createSignal(Date.now())
  const [refreshing, setRefreshing] = createSignal(false)

  const client = createMemo(() => {
    const entry = ctx()

    // SAFETY: the real `rpc` is generic over the definition and answers each with its own client; `UsageApi` spells the one
    // definition it is called with out, which is the whole gap the cast crosses.
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- the generic-to-overloads gap is the whole reason for the cast
    return entry ? usageClient(entry.sdk.api as unknown as UsageApi) : undefined
  })

  const load = async (force: boolean) => {
    const api = client()

    if (!api) return

    // One forced ask at a time: it reaches the provider's endpoint, so a second click while one is out does nothing.
    if (force) {
      if (refreshing()) return
      setRefreshing(true)
    }

    try {
      setState(await whenAvailable(() => (force ? api.refresh() : api.state())))
      setFailure(undefined)
    } catch (error) {
      setFailure(messageOf(error))
    }

    if (force) setRefreshing(false)
    setNow(Date.now())
  }

  createEffect(() => {
    const api = client()

    if (!api) return

    void load(false)
    const stop = api.onChanged(() => void load(false))
    const timer = setInterval(() => void load(false), pollMs)

    onCleanup(() => {
      stop()
      clearInterval(timer)
    })
  })

  return {
    state,
    failure,
    now,
    /** True while a forced ask is out. */
    refreshing,
    /** One provider's row, if the server has one. */
    row: (provider: string): UsageRow | undefined => state()?.rows.find((row) => row.provider === provider),
    /** Asks the key's endpoint again. */
    refresh: () => load(true),
  }
}

export type Usage = ReturnType<typeof createUsage>

/** The meters of the server a screen in the app (the model picker) is on. */
export function createServerUsage(): Usage {
  const server = useServer()

  return createUsage(() => server.ctx)
}

/** The meters of the server the settings screen shows. */
export function createSettingsUsage(pollMs: number = POLL_MS): Usage {
  const { ctx } = useSettingsRpc()

  return createUsage(ctx, pollMs)
}

/** The app's translator with keys as plain strings, which is what the pure views take. */
export function useTranslate(): Translate {
  const language = useLanguage()

  // SAFETY: the views only pass the keys of `quiet.usage.*`, which both dictionaries have (`parity.test.ts` holds them to it).
  return (key, params) => language.t(key as never, params)
}
