import { Icon, type IconProps } from "@opencode/ui/icon"
import { showToast, type ToastOptions } from "@opencode/ui/toast"
import { useI18n } from "@opencode/ui/context/i18n"
import { useTheme } from "@opencode/ui/theme/context"
import { ToastHost } from "@opencode/quiet-kit"
import { createEffect, type JSX } from "solid-js"
import { Predicate } from "effect"
import { useLanguage } from "@/runtime/i18n/language"
import { acknowledgeLocalStorageNotice, localStorageNoticePending } from "@/runtime/persistence/storage"

type AppToastOptions = Omit<ToastOptions, "icon"> & {
  icon?: IconProps["name"]
}

// molly: the kit draws every toast of the app (`ToastHost`, registered with the engine in `@opencode/ui/toast`); callers keep
// `showToast`. Upstream's `Toast.Region` stays in `@opencode/ui` for the component tests and the Lab pages that mount it.
export function ToastRegion() {
  const language = useLanguage()
  const i18n = useI18n()
  const theme = useTheme()

  // A write can fail before this region mounts, so the notice waits in storage state until shown once.
  createEffect(() => {
    if (!localStorageNoticePending()) return
    acknowledgeLocalStorageNotice()
    showAppToast({
      variant: "error",
      title: language.t("toast.storage.writeFailed.title"),
      description: language.t("toast.storage.writeFailed.description"),
    })
  })

  return <ToastHost label={language.t("toast.region.label")} dismissLabel={i18n.t("ui.common.dismiss")} scheme={theme.mode()} />
}

function showAppToast(options: AppToastOptions | string) {
  if (Predicate.isString(options)) return showToast(options)

  return showToast({
    ...options,
    icon: resolveIcon(options.icon),
    actions: options.actions?.map((action) => ({
      ...action,
      variant: action.onClick === "dismiss" ? "secondary" : "primary",
    })),
  })
}

export { showAppToast as showToast }

// The kit draws its own mark for success, error and loading; only an icon the caller named is drawn here.
function resolveIcon(name: IconProps["name"] | undefined) {
  if (!name) return undefined

  // SAFETY: Solid resolves a function child as a JSX accessor under the toast's render owner, not this imperative
  // call site, so the accessor stands in for the element.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- see SAFETY above
  return (() => <Icon name={name} />) as unknown as JSX.Element
}
