import { useLocation } from "@solidjs/router"
import { createEffect } from "solid-js"
import { QuietSettingsScreen } from "@/quiet/settings/screen"
import { settingsViewUrl } from "./route"
import { useSettingsSurface } from "./surface"

// molly: Settings is the Quiet screen and nothing else; upstream's tab strip, its Preferences, Extensions, Servers and
// the other pages are gone. A link that names a page Settings no longer has (a saved route, an old `?tab=general`)
// opens Appearance, and the address is corrected to say so.
export function SettingsScreen() {
  const surface = useSettingsSurface()
  const location = useLocation()

  createEffect(() => {
    const canonical = settingsViewUrl(surface.view())

    if (`${location.pathname}${location.search}` !== canonical) surface.replace(surface.view())
  })

  return <QuietSettingsScreen />
}
