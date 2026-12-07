import { createSignal, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { WarningIcon } from "@opencode/quiet-kit/icons"
import { Button, Card, Notice, Row, Section, SettingsPage, Toggle } from "@opencode/quiet-kit"
import type { DeveloperSandboxProps } from "./model"

/**
 * Settings, Developer: the advanced sandbox switch. It is not a permission mode (those are in the composer and in Safety);
 * it takes the sandbox from every agent's commands, so turning it on asks first. It renders into the settings screen's
 * `main`, below Bench.
 */
export function QuietDeveloperSandbox(props: DeveloperSandboxProps) {
  const t = useLanguage().t
  const [confirm, setConfirm] = createSignal(false)

  return (
    <SettingsPage page="developerSandbox">
      <Section
        quiet="developerSandboxSection"
        title={t("quiet.developer.sandbox.title")}
        description={t("quiet.developer.sandbox.description")}
      >
        <Row title={t("quiet.developer.sandboxOff.title")} description={t("quiet.developer.sandboxOff.hint")}>
          <Toggle
            label={t("quiet.developer.sandboxOff.label")}
            checked={props.off}
            disabled={props.busy}
            onChange={(off) => {
              if (off) return setConfirm(true)

              setConfirm(false)
              props.onChange(false)
            }}
            quiet="sandboxOffSwitch"
          />
        </Row>
        <Show when={confirm()}>
          <Card tone="warn" role="alertdialog" aria-label={t("quiet.developer.sandboxOff.ask")}>
            <Notice
              tone="warning"
              icon={<WarningIcon size={14} />}
              actions={
                <>
                  <Button
                    variant="danger"
                    onClick={() => {
                      setConfirm(false)
                      props.onChange(true)
                    }}
                  >
                    {t("quiet.safety.class.offConfirm")}
                  </Button>
                  <Button onClick={() => setConfirm(false)}>{t("quiet.safety.class.cancel")}</Button>
                </>
              }
            >
              {t("quiet.developer.sandboxOff.ask")}
            </Notice>
          </Card>
        </Show>
        <Show when={props.error}>{(message) => <Notice tone="danger">{message()}</Notice>}</Show>
      </Section>
    </SettingsPage>
  )
}
