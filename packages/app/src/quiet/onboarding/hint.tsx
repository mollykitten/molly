import { useLanguage } from "@/runtime/i18n/language"
import { Button, Card, Inline, Text } from "@opencode/quiet-kit"
import "./onboarding.css"

/**
 * The card an existing person gets once, in place of the setup: Molly used to read `~/.claude` on its own and does not any
 * more, so the one thing that may be missing is a way to bring that over. Nothing is read until they press Import.
 */
export function QuietImportHint(props: { scheme: "dark" | "light"; onImport: () => void; onDismiss: () => void }) {
  const t = useLanguage().t

  return (
    <div class="q-root qob-hint" data-th={props.scheme}>
      <Card quiet="importHint" role="region" aria-label={t("quiet.onboarding.hint.title")}>
        <Text as="div" size="heading">
          {t("quiet.onboarding.hint.title")}
        </Text>
        <Text as="div" size="small" tone="muted">
          {t("quiet.onboarding.hint.body")}
        </Text>
        <Inline gap={2}>
          <Button variant="primary" quiet="importHintOpen" onClick={props.onImport}>
            {t("quiet.onboarding.hint.open")}
          </Button>
          <Button quiet="importHintDismiss" onClick={props.onDismiss}>
            {t("quiet.onboarding.hint.dismiss")}
          </Button>
        </Inline>
      </Card>
    </div>
  )
}
