import { createSignal, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { WarningIcon } from "../shell/icons"
import type { DeveloperSandboxProps } from "./model"
import { ErrorLine, Notice, Row, SectionHead, Switch } from "./parts"
import "./settings.css"

/**
 * Settings, Developer: the advanced sandbox switch. It is not a permission mode (those are in the composer and in Safety);
 * it takes the sandbox from every agent's commands, so turning it on asks first. It renders into the settings screen's
 * `main`, below Bench.
 */
export function QuietDeveloperSandbox(props: DeveloperSandboxProps) {
  const t = useLanguage().t
  const [confirm, setConfirm] = createSignal(false)

  return (
    <div class="qs-page" data-page="developerSandbox">
      <section class="qs-section" data-quiet="developerSandboxSection">
        <SectionHead title={t("quiet.developer.sandbox.title")} hint={t("quiet.developer.sandbox.description")} />
        <Row title={t("quiet.developer.sandboxOff.title")} hint={t("quiet.developer.sandboxOff.hint")}>
          <Switch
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
          <div class="qs-confirm" role="alertdialog" aria-label={t("quiet.developer.sandboxOff.ask")}>
            <Notice tone="warn" icon={<WarningIcon size={14} />}>
              {t("quiet.developer.sandboxOff.ask")}
            </Notice>
            <div>
              <button
                type="button"
                data-danger=""
                onClick={() => {
                  setConfirm(false)
                  props.onChange(true)
                }}
              >
                {t("quiet.safety.class.offConfirm")}
              </button>
              <button type="button" onClick={() => setConfirm(false)}>
                {t("quiet.safety.class.cancel")}
              </button>
            </div>
          </div>
        </Show>
        <ErrorLine message={props.error} />
      </section>
    </div>
  )
}
