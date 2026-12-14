import { useLocation, useNavigate } from "@solidjs/router"
import { createEffect, createMemo, on } from "solid-js"
import { createSimpleContext } from "@opencode/ui/context"
import { useLayout, type LayoutRoute } from "@/shell/state/layout"
import { useTabs } from "@/shell/tabs/tabs"
import { useProjectNavigation } from "@/shell/project-navigation"
import { useServers } from "@/runtime/server/registry"
import { useCommand } from "@/shell/commands/command"
import { createSettingsPages } from "@/runtime/plugin/settings-pages"
import { useSettingsServers } from "./servers/inventory"
import { chosenServer, parseSettingsView, settingsViewUrl, type SettingsRootTab, type SettingsView } from "./route"

export type { SettingsRootTab, SettingsView } from "./route"

export const { use: useSettingsSurface, provider: SettingsSurfaceProvider } = createSimpleContext({
  name: "SettingsSurface",
  gate: false,
  init: () => {
    const navigate = useNavigate()
    const layout = useLayout()
    const command = useCommand()
    const servers = useSettingsServers()
    const registry = useServers()
    const tabs = useTabs()
    const projectNavigation = useProjectNavigation()

    const location = useLocation<{
      settings?: { route: Exclude<LayoutRoute, { type: "settings" }> }
    }>()

    const plugins = createSettingsPages()
    const open = () => layout.route().type === "settings"

    // While Settings is closed, the current tab is where it would open from.
    const source = () => {
      const route = layout.route()

      if (route.type !== "settings") return route

      return location.state?.settings?.route ?? { type: "home" as const }
    }

    const view = () => parseSettingsView(location.search)

    // The server of the tab settings opened from, which per-server pages show until another is selected (`selectServer`).
    const sourceServer = createMemo(() => {
      const route = source()

      if (projectNavigation() && open())
        return tabs.restoreTab(route)?.server ?? tabs.lastTarget()?.server ?? layout.home.selection().server

      if (route.type === "session") return route.server

      if (route.type === "draft")
        return tabs.store.find((item) => item.type === "draft" && item.draftID === route.draftID)?.server

      return layout.home.selection().server
    })

    const server = createMemo(() => {
      const list = servers()
      const key = chosenServer(view()) ?? sourceServer()

      return (
        list.find((item) => item.key === key) ??
        list.find((item) => !!item.connection && registry.local(item.connection)) ??
        list[0]
      )
    })

    let focus: HTMLElement | undefined

    const show = (view: SettingsView) => {
      const route = layout.route()

      if (route.type !== "settings" && document.activeElement instanceof HTMLElement) focus = document.activeElement
      navigate(settingsViewUrl(view), {
        replace: route.type === "settings",
        state: { settings: { route: route.type === "settings" ? source() : route } },
      })
    }

    const close = () => {
      if (open()) command.trigger("common.goBack")
    }

    createEffect(
      on(
        open,
        (value) => {
          if (value) return

          if (focus?.isConnected) focus.focus({ preventScroll: true })
          focus = undefined
        },
        { defer: true },
      ),
    )

    return {
      active: open,
      route: source,
      view,
      /** The server the pages show; undefined only while no server is listed. */
      server,
      sourceServer,
      plugins,
      open(tab: SettingsRootTab = "appearance") {
        // Moving between pages keeps the server the person chose.
        const server = open() ? view().server : undefined

        show(server ? { type: "root", tab, server } : { type: "root", tab })
      },
      /** Shows another server on the per-server pages, staying on the current page. */
      selectServer(server: string) {
        show({ type: "root", tab: view().tab, server })
      },
      replace(view: SettingsView) {
        show(view)
      },
      close,
    }
  },
})
