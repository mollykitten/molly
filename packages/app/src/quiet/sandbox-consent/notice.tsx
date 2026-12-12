import { Show } from "solid-js"
import { Button, Notice, Text } from "@molly/quiet-kit"
import { WarningIcon } from "@molly/quiet-kit/icons"
import { useLanguage } from "@/runtime/i18n/language"
import "./consent.css"

export type SandboxConsentNoticeProps = {
  /** The server the question is about, as the window names it. */
  name: string
  busy: boolean
  /** Why the server did not save the answer. */
  error?: string
  onAllow: () => void
  onDismiss: () => void
}

/**
 * Commands on this server are refused because its system has no sandbox: the question, where the person is about to ask
 * for work. It says what a yes means before there is a button for it.
 */
export function SandboxConsentNotice(props: SandboxConsentNoticeProps) {
  const t = useLanguage().t

  return (
    <Notice
      class="q-sandbox-consent"
      quiet="sandboxConsent"
      tone="warning"
      boxed
      icon={<WarningIcon size={14} />}
      title={t("quiet.consent.title", { name: props.name })}
      actions={
        <>
          <Button size="sm" variant="danger" loading={props.busy} onClick={() => props.onAllow()}>
            {t("quiet.consent.allow")}
          </Button>
          <Button size="sm" disabled={props.busy} onClick={() => props.onDismiss()}>
            {t("quiet.consent.later")}
          </Button>
        </>
      }
    >
      {t("quiet.consent.body")}
      <Show when={props.error}>
        {(reason) => (
          <Text as="div" size="small" tone="danger" quiet="sandboxConsentError" role="alert">
            {t("quiet.safety.error.write", { reason: reason() })}
          </Text>
        )}
      </Show>
    </Notice>
  )
}
