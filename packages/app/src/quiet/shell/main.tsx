import { createEffect, createMemo, onCleanup, Suspense, type JSX } from "solid-js"
import { useTheme } from "@opencode/ui/theme/context"
import { PluginSlot } from "@/runtime/plugin/render"
import { PluginServerCover } from "@/runtime/plugin/server-shell"
import { usePlatform } from "@/runtime/platform/platform"
import { windowDragEnabled } from "@/session/header/drag-area"
import { useLayout } from "@/shell/state/layout"
import { useSettingsSurface } from "@/settings/surface"
import { createQuietNav } from "../adapter/nav"
import { createQuietLayout, QuietLayoutContext } from "./layout"
import type { QuietNav, QuietScreen, QuietTopbarModel } from "./model"
import { QuietShell } from "./shell"

const TOPBAR_HEIGHT = { home: 40, session: 48, focus: 48, settings: 48, memory: 48 } as const

/**
 * molly's shell for the Quiet theme, in place of upstream's titlebar, sidebar and frame: the navigation and the top
 * bar of the mockups around the routed page. Upstream's titlebar stays mounted out of sight (see shell.tsx) because it
 * owns the tab state and the tab commands.
 */
export function QuietMain(props: { children: JSX.Element }) {
  const theme = useTheme()
  const platform = usePlatform()
  const layout = useLayout()
  const settings = useSettingsSurface()
  const page = createQuietLayout()
  const nav = createQuietNav()

  const screen = createMemo<QuietScreen>(() => page.screen() ?? (layout.route().type === "session" ? "session" : "home"))

  const topbar = createMemo<QuietTopbarModel>(() => page.topbar() ?? { type: "label", text: "molly" })

  // SAFETY: a settings nav item's key names one of the settings tabs.
  const openSettings = (tab: string) =>
    tab === "back" ? settings.close() : settings.open(tab as Parameters<typeof settings.open>[0])

  const navigation = createMemo<QuietNav>(() => {
    const current = screen()

    if (current === "focus") return { type: "rail" }

    if (current === "memory") return { type: "rail", active: "memory", full: true }

    if (current === "session") return nav.groups()

    // The settings screen publishes its own navigation.
    if (current === "settings" && page.nav()) return page.nav()!

    return nav.home()
  })

  // The window's traffic lights sit in the bar's left corner, centered on its height.
  createEffect(() => {
    if (platform.platform !== "desktop" || platform.os !== "macos") return
    const zoom = platform.webviewZoom?.() ?? 1
    const y = ((TOPBAR_HEIGHT[screen()] - 12) / 2) * zoom
    // Upstream's titlebar places them too, when it mounts; this runs after it.
    const timer = setTimeout(() => void platform.setTrafficLightsPosition?.({ x: 16 * zoom, y }), 0)
    onCleanup(() => clearTimeout(timer))
  })

  return (
    <QuietLayoutContext.Provider value={page}>
      <QuietShell
        theme={theme.mode()}
        screen={screen()}
        page={page.page()}
        topbar={topbar()}
        nav={navigation()}
        actions={nav.actions(openSettings)}
        aside={page.aside()}
        draggable={windowDragEnabled(platform)}
        background={<PluginSlot at="stage.background" input={{}} />}
      >
        <PluginServerCover>
          <Suspense>{props.children}</Suspense>
        </PluginServerCover>
      </QuietShell>
    </QuietLayoutContext.Provider>
  )
}
