import { useLanguage } from "@/runtime/i18n/language"
import { useSettingsSurface } from "@/settings/surface"
import { createSettingsUsage } from "./data"
import { QuietUsage } from "./page"
import { PerServer } from "../settings/per-server"

function UsageBody() {
  const surface = useSettingsSurface()
  const usage = createSettingsUsage()

  return (
    <QuietUsage
      state={usage.state()}
      failure={usage.failure()}
      now={usage.now()}
      retry={() => void usage.refresh()}
      refresh={() => void usage.refresh()}
      refreshing={usage.refreshing()}
      openModels={() => surface.open("models")}
    />
  )
}

/** Settings, Usage, on the server the settings screen shows. */
export function UsagePage() {
  const t = useLanguage().t

  return <PerServer title={t("quiet.usage.title")}>{() => <UsageBody />}</PerServer>
}
