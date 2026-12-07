import { createEffect } from "solid-js"
import { showToast } from "@opencode/ui/toast"
import { useSettingsSurface } from "@/settings/surface"
import { alertsFor, loadSeen, saveSeen, type Alert } from "./alerts"
import { BACKGROUND_POLL_MS, createSettingsUsage, useTranslate } from "./data"
import { clock, providerName, resetOf, resetText, windowLabel } from "./view"

/**
 * The warnings at 80% and 95% of a window, as toasts: one per level per window, remembered by this device so a reload does
 * not repeat them. It draws nothing; it watches the meters the Usage page shows and speaks when one crosses a level.
 */
export function QuietUsageAlerts() {
  const surface = useSettingsSurface()
  const usage = createSettingsUsage(BACKGROUND_POLL_MS)
  const t = useTranslate()

  let seen = loadSeen()

  const speak = (alert: Alert, now: number) => {
    const provider = providerName(alert.provider)
    const reset = resetText(resetOf(alert.resetsAt, now, clock), t)

    showToast({
      variant: alert.level > 0 ? "error" : "default",
      title:
        alert.percent === undefined
          ? t("quiet.usage.alert.close", { provider, window: windowLabel(alert.window, t) })
          : alert.window === "key"
            ? t("quiet.usage.alert.key", { provider, percent: alert.percent })
            : t("quiet.usage.alert.window", { provider, percent: alert.percent, window: windowLabel(alert.window, t) }),
      description: reset ? t("quiet.usage.alert.reset", { reset }) : undefined,
      duration: 12_000,
      actions: [{ label: t("quiet.usage.title"), onClick: () => surface.open("usage") }],
    })
  }

  createEffect(() => {
    const state = usage.state()

    if (!state) return

    const now = Date.now()
    const next = alertsFor(state, seen, now)

    seen = next.seen

    for (const alert of next.alerts) speak(alert, now)

    if (next.alerts.length > 0) saveSeen(seen)
  })

  return null
}
