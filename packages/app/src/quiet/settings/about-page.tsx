import { SettingsAbout } from "@/settings/about/about"
import "@/settings/settings.css"
import "./settings.css"

/**
 * Settings, About: Molly's name, the version and the one line that credits OpenCode and opens its license. The licenses
 * of what Molly ships are owed to their authors, so this page stays whatever else Settings drops.
 */
export function AboutPage() {
  return (
    <div class="qs-page settings-about" data-page="about">
      <SettingsAbout active />
    </div>
  )
}
