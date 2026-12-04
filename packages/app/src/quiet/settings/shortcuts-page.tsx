import { createMemo } from "solid-js"
import { useCommand } from "@/shell/commands/command"
import { usePluginHost } from "@/runtime/plugin/host"
import { useSettings } from "@/settings/model"
import { createKeybindSettingsController } from "./shortcuts-controller"
import { QuietShortcuts } from "./shortcuts"

/** Settings, Shortcuts: the command registry's catalog with the user's overrides from the settings store. */
export function ShortcutsPage() {
  const command = useCommand()
  const settings = useSettings()
  const host = usePluginHost()
  const plugins = createMemo(() => new Set(host.definitions().map((definition) => definition.id)))

  const controller = createKeybindSettingsController({ command, plugins, settings })

  return (
    <QuietShortcuts
      groups={controller.catalog.groups}
      filtered={controller.catalog.filtered}
      title={controller.catalog.title}
      keybind={controller.catalog.keybind}
      active={controller.capture.active()}
      prefix={controller.capture.prefix()}
      extendable={controller.capture.extendable}
      custom={controller.settings.isCustom}
      hasOverrides={controller.settings.hasOverrides()}
      notice={controller.notice()}
      onCapture={(id) => {
        controller.dismissNotice()
        controller.capture.toggle(id)
      }}
      onExtend={controller.capture.extend}
      onUnbind={controller.capture.unbind}
      onResetOne={controller.settings.resetOne}
      onResetAll={controller.settings.reset}
    />
  )
}
