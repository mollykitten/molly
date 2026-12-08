import { createEffect, createMemo, on, onCleanup, Show, Suspense, type JSX } from "solid-js"
import { useTheme } from "@opencode/ui/theme/context"
import { PluginSlot } from "@/runtime/plugin/render"
import { PluginServerCover } from "@/runtime/plugin/server-shell"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { windowDragEnabled } from "@/session/header/drag-area"
import { useCommand } from "@/shell/commands/command"
import { useLayout } from "@/shell/state/layout"
import { useSettingsSurface } from "@/settings/surface"
import { createAutomationsController } from "@/automations/model"
import { createInboxIngest } from "../adapter/automations"
import { runningCount, waitingCount } from "../adapter/badge"
import { createQuietBoard } from "../adapter/board"
import { createBoardStore } from "../adapter/board-store"
import { createQuietNav } from "../adapter/nav"
import { QuietBoard } from "../board/board"
import { TOPBAR_HEIGHT } from "@molly/quiet-kit"
import { QuietOnboardingHost } from "../onboarding/host"
import { QuietUsageAlerts } from "../usage/alerts-host"
import { QuietDataContext } from "./data"
import { createQuietLayout, QuietLayoutContext } from "./layout"
import { createSidebarFold } from "./fold"
import { createSidebarWidth } from "./width"
import type { QuietPagesNav, QuietPlace, QuietPlaces, QuietScreen, QuietTopbarModel } from "./model"
import { QuietShell } from "./shell"

/** Folds the one sidebar to its strip and opens it again (⌘\ on a Mac, Ctrl+\ elsewhere). */
export const sidebarFoldCommand = { id: "quiet.sidebar.fold", keybind: "mod+\\" }

/**
 * molly's shell for the Quiet theme, in place of upstream's titlebar, sidebar and frame: the navigation and the top
 * bar of the mockups around the routed page. Upstream's titlebar stays mounted out of sight (see shell.tsx) because it
 * owns the tab state and the tab commands.
 */
export function QuietMain(props: { children: JSX.Element }) {
  const theme = useTheme()
  const platform = usePlatform()
  const language = useLanguage()
  const layout = useLayout()
  const settings = useSettingsSurface()
  const page = createQuietLayout()
  const nav = createQuietNav()
  const store = createBoardStore()
  const automations = createAutomationsController()
  const command = useCommand()

  // A new task opens a draft in the project of the board's tab, or in the last one used.
  const board = createQuietBoard({
    inbox: nav.inbox,
    store,
    controller: automations,
    newTask: (name) => {
      const project = nav.projects().find((item) => item.name === name)

      void nav.newDraft(project?.key)
      page.setBoard(false)
    },
  })

  createInboxIngest(store)

  const boardOpen = () => page.board()

  const screen = createMemo<QuietScreen>(() =>
    boardOpen() ? "board" : (page.screen() ?? (layout.route().type === "session" ? "session" : "home")),
  )

  // The board is a place of the sidebar, as Inbox is: its name in the bar.
  const topbar = createMemo<QuietTopbarModel>(() =>
    boardOpen() ? { type: "title", text: language.t("quiet.nav.kanban") } : (page.topbar() ?? { type: "label", text: "molly" }),
  )

  // Going anywhere else (a card opens its session, the sidebar opens the automations) leaves the board.
  createEffect(
    on(
      () => JSON.stringify(layout.route()),
      () => page.setBoard(false),
      { defer: true },
    ),
  )

  // SAFETY: a settings nav item's key names one of the settings tabs.
  const openSettings = (tab: string) =>
    tab === "back" ? settings.close() : settings.open(tab as Parameters<typeof settings.open>[0])

  // Kanban is a place of the sidebar without a route of its own: it opens the board over the page, and a second press leaves it
  // open. Any other choice closes it, the page already on screen included (Inbox under the board, the session it came from).
  const actions = () => {
    const base = nav.actions(openSettings)

    return {
      ...base,
      place: (key: QuietPlace) => (key === "kanban" ? page.setBoard(true) : (page.setBoard(false), base.place(key))),
      openSession: (key: string) => (page.setBoard(false), base.openSession(key)),
      newSession: () => (page.setBoard(false), base.newSession()),
      settings: (key: string) => (page.setBoard(false), base.settings(key)),
    }
  }

  // One sidebar on every screen; Settings lists its pages in a column of its own, beside the page, with the way back at the foot.
  const pages = createMemo<QuietPagesNav | undefined>(() => {
    const list = screen() === "settings" ? page.nav() : undefined

    return list?.type === "settings" ? list : undefined
  })

  const waiting = createMemo(() => waitingCount(nav.inbox.entries()))
  const running = createMemo(() => runningCount(nav.inbox.entries()))

  const places = createMemo<QuietPlaces>(() => {
    const current = screen()

    return {
      active:
        current === "board"
          ? "kanban"
          : current === "memory" || current === "automations" || current === "inbox"
            ? current
            : undefined,
      waiting: waiting(),
      running: running(),
    }
  })

  // Something beside the page (the session's inspector, the history of Memory, the inbox of Automations, the list of Settings pages)
  // and the board's five columns need a wider window to keep the sidebar open.
  const fold = createSidebarFold({
    need: () => (boardOpen() ? "board" : screen() === "focus" || !!pages() || !!page.aside() ? "beside" : "page"),
  })

  const navWidth = createSidebarWidth()

  command.register("quiet-sidebar", () => [
    {
      ...sidebarFoldCommand,
      title: language.t("quiet.nav.foldCommand"),
      category: language.t("command.category.view"),
      onSelect: () => void fold.toggle("keyboard"),
    },
  ])

  // The Dock icon shows how many sessions wait on the person; 0 takes the badge off. Windows keeps upstream's taskbar
  // overlay (`DesktopEffects`), which counts the same sessions its own way, so only macOS is driven from here.
  // `waiting` is a memo, so the Dock is told only when the number changes, not on every update of a session.

  createEffect(() => {
    if (platform.platform !== "desktop" || platform.os !== "macos" || !platform.setTaskbarBadge) return
    const count = waiting()
    void platform
      .setTaskbarBadge(count, count > 0 ? language.plural("notification.taskbar.badge", count) : "")
      .catch(() => undefined)
  })

  onCleanup(() => {
    if (platform.platform === "desktop" && platform.os === "macos")
      void platform.setTaskbarBadge?.(0, "").catch(() => undefined)
  })

  // The window's traffic lights sit in the bar's left corner, centered on its height.
  createEffect(() => {
    if (platform.platform !== "desktop" || platform.os !== "macos") return
    const zoom = platform.webviewZoom?.() ?? 1
    const y = (((screen() === "home" ? TOPBAR_HEIGHT.compact : TOPBAR_HEIGHT.regular) - 12) / 2) * zoom
    // Upstream's titlebar places them too, when it mounts; this runs after it.
    const timer = setTimeout(() => void platform.setTrafficLightsPosition?.({ x: 16 * zoom, y }), 0)
    onCleanup(() => clearTimeout(timer))
  })

  return (
    <QuietLayoutContext.Provider value={page}>
      <QuietDataContext.Provider value={{ store, waiting: board.waiting, controller: automations, inbox: nav.inbox }}>
        <QuietShell
          theme={theme.mode()}
          screen={screen()}
          page={page.page()}
          topbar={topbar()}
          nav={nav.groups()}
          pages={pages()}
          places={places()}
          fold={{
            folded: fold.folded(),
            over: fold.over(),
            still: fold.still(),
            onToggle: () => fold.toggle("pointer"),
            onClose: fold.close,
          }}
          navWidth={{
            width: navWidth.width(),
            onResize: navWidth.resize,
            onResizeEnd: navWidth.commit,
            onReset: navWidth.reset,
          }}
          actions={actions()}
          draggable={windowDragEnabled(platform)}
          background={<PluginSlot at="stage.background" input={{}} />}
          aside={boardOpen() ? undefined : page.aside()}
        >
          <Show when={boardOpen()}>
            <QuietBoard model={board.model()} />
          </Show>
          {/* The page stays mounted under the board, so going back to the chat finds it as it was. */}
          <div class="q-host" hidden={boardOpen()}>
            <PluginServerCover>
              <Suspense>{props.children}</Suspense>
            </PluginServerCover>
          </div>
        </QuietShell>
        {/* The first-run setup, over the whole window; it shows only when the server says it was not done. */}
        <QuietOnboardingHost />
        {/* The warnings at 80% and 95% of a subscription window or a key's limit. */}
        <QuietUsageAlerts />
      </QuietDataContext.Provider>
    </QuietLayoutContext.Provider>
  )
}
