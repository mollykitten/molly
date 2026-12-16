import { createMemo, Show, untrack, type Accessor } from "solid-js"
import {
  createMemoryController,
  memoryModel,
  QuietMemory,
  QuietMemoryHistory,
  quietMemoryStyles,
  type MemoryModel,
  type MemoryText,
} from "@opencode/gui-plugins/memory/quiet"
import { useLanguage } from "@/runtime/i18n/language"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { useLayout } from "@/shell/state/layout"
import { useQuietAside, useQuietScreen, useQuietTopbar } from "../shell/layout"

/** The window's language as the Memory screen reads it. */
export function useMemoryText(): Accessor<MemoryText> {
  const language = useLanguage()

  return () => ({
    locale: language.intl(),
    t: (key, params) => language.t(key, params),
    plural: (key, count, params) => language.plural(key, count, params),
  })
}

/**
 * The Memory screen's frame: it tells the shell which screen this is, what the top bar says, and what the aside is, and
 * draws the page. The model comes from the controller on real data, and from a fixture in the Lab.
 */
export function QuietMemoryFrame(props: { model: Accessor<MemoryModel> }) {
  useQuietScreen(() => "memory")

  useQuietTopbar(() => {
    const topbar = props.model().topbar

    return { type: "page", title: topbar.title, suffix: topbar.suffix, note: topbar.note }
  })

  useQuietAside(() => <QuietMemoryHistory model={props.model()} />)

  return (
    <>
      <style>{quietMemoryStyles}</style>
      <QuietMemory model={props.model()} />
    </>
  )
}

function LiveMemory(props: { client: Parameters<typeof createMemoryController>[0]["client"]; directory?: string }) {
  const text = useMemoryText()

  const memory = createMemoryController({ client: props.client, directory: props.directory, text })

  return <QuietMemoryFrame model={memory.model} />
}

/** The learner's screen of the server the window works with: the one new sessions go to, else the first visible. */
export function QuietMemoryScreen() {
  const global = useGlobal()
  const servers = useServers()
  const layout = useLayout()
  const text = useMemoryText()

  const target = createMemo(() => {
    const selection = layout.home.selection()

    const conn =
      servers.visible.find((item) => ServerConnection.key(item) === selection.server) ?? servers.visible[0]

    if (!conn) return undefined

    const ctx = global.serverCtx(ServerConnection.key(conn))

    if (!ctx) return undefined

    return { key: ServerConnection.key(conn), ctx, directory: selection.directory }
  })

  // With no server to ask, the page is its chrome and one line saying so.
  const unavailable = createMemo(() =>
    memoryModel({
      overview: undefined,
      status: "unavailable",
      ui: { tab: "skills", filter: "all", snapshots: false, errors: {} },
      actions: noActions,
      text: text(),
      now: Date.now(),
    }),
  )

  // Keyed by the server's key, a string, so a notification that rebuilds the target does not rebuild the screen (and drop
  // an open editor); another server is another learner to read. The client is read once for the key it belongs to.
  return (
    <Show when={target()?.key} keyed fallback={<QuietMemoryFrame model={unavailable} />}>
      {(_server) => {
        const found = untrack(target)

        if (!found) return undefined

        return <LiveMemory client={found.ctx.sdk.api} directory={found.directory} />
      }}
    </Show>
  )
}

const noActions: Parameters<typeof memoryModel>[0]["actions"] = {
  tab() {},
  filter() {},
  decide() {},
  openCard() {},
  inputCard() {},
  saveCard() {},
  closeCard() {},
  openSkill() {},
  inputSkill() {},
  saveSkill() {},
  closeSkill() {},
  flag() {},
  undo() {},
  dismiss() {},
  unarchive() {},
  openFact() {},
  inputFact() {},
  saveFact() {},
  closeFact() {},
  removeFact() {},
  snapshots() {},
  restore() {},
  openSettings() {},
  inputSettings() {},
  saveSettings() {},
  closeSettings() {},
}
