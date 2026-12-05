import { useLanguage } from "@/runtime/i18n/language"
import "./onboarding.css"

/**
 * The card an existing person gets once, in place of the setup: Molly used to read `~/.claude` on its own and does not any
 * more, so the one thing that may be missing is a way to bring that over. Nothing is read until they press Import.
 */
export function QuietImportHint(props: { scheme: "dark" | "light"; onImport: () => void; onDismiss: () => void }) {
  const t = useLanguage().t

  return (
    <div class="q-root qob-hint" role="region" aria-label={t("quiet.onboarding.hint.title")} data-th={props.scheme} data-quiet="importHint">
      <div class="qob-hint-title">{t("quiet.onboarding.hint.title")}</div>
      <div class="qob-hint-body">{t("quiet.onboarding.hint.body")}</div>
      <div class="qob-hint-actions">
        <button type="button" data-kind="primary" data-quiet="importHintOpen" onClick={props.onImport}>
          {t("quiet.onboarding.hint.open")}
        </button>
        <button type="button" data-quiet="importHintDismiss" onClick={props.onDismiss}>
          {t("quiet.onboarding.hint.dismiss")}
        </button>
      </div>
    </div>
  )
}
