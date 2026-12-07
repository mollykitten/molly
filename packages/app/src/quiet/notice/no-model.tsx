import { Button, Card, Text } from "@opencode/quiet-kit"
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
    <Card class="q-nomodel" radius="2xl" role="status" quiet="noModel">
      <div class="q-nomodel-text">
        <Text tone="strong" class="q-nomodel-title">
          {language.t("quiet.noModel.title")}
        </Text>
        <Text tone="muted" size="small">
          {language.t("quiet.noModel.body")}
        </Text>
      </div>
      <Button size="lg" rounding="pill" variant="inverse" quiet="noModelConnect" onClick={() => props.onConnect()}>
        {language.t("quiet.noModel.connect")}
      </Button>
    </Card>
  )
}
