import { useLanguage } from "@/runtime/i18n/language"
import "../shell/tokens.css"
import "./notice.css"

/**
 * Nothing is connected, so Molly has no model to answer with. A hairline card above the composer: one sentence, and the
 * way to Settings → Providers. It sits in the page; the cat and the question stay.
 */
export function QuietNoModel(props: { onConnect: () => void }) {
  const language = useLanguage()

  return (
    <div class="q-nomodel" role="status" data-quiet="noModel">
      <div class="q-nomodel-text">
        <strong>{language.t("quiet.noModel.title")}</strong>
        <span>{language.t("quiet.noModel.body")}</span>
      </div>
      <button type="button" data-quiet="noModelConnect" onClick={() => props.onConnect()}>
        {language.t("quiet.noModel.connect")}
      </button>
    </div>
  )
}
