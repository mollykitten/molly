import { createEffect } from "solid-js"
import { QuietSettingsScreen } from "@/quiet/settings/screen"
import { quietSettingsPage } from "@/quiet/settings/pages"
import { useSettingsSurface } from "./surface"

// molly: Settings is the Quiet screen and nothing else; upstream's tab strip, its Preferences, Extensions, Servers and
// the other pages are gone. A view that names a page Settings no longer has (a saved link, a plugin page, a project's
// settings) opens Appearance, and so does plain `/settings`, which is Preferences upstream.
export function SettingsScreen() {
  const surface = useSettingsSurface()

  createEffect(() => {
    if (!quietSettingsPage(surface.view())) surface.replace({ type: "root", tab: "appearance" })
  })

  return <QuietSettingsScreen />
}
