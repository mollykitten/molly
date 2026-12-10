import { createSignal, Show } from "solid-js"
import { showToast } from "@opencode/ui/toast"
import { usePlugin } from "@opencode/plugin/gui"
import { Updater } from "@opencode/plugin/gui/updater"
import { Button, Row, Section, Toggle } from "@molly/quiet-kit"
import { UpdaterPreferences } from "./contract"
import type definition from "./index"

/**
 * Updates in the Quiet shell's Settings, which has no plugin settings sections: automatic checks and a check now. The app
 * renders it inside the updater's contribution; it draws nothing outside the desktop app.
 */
export function QuietUpdates() {
  const ctx = usePlugin<typeof definition>()

  return (
    <Show when={ctx.desktop}>
      <Rows />
    </Show>
  )
}

function Rows() {
  const ctx = usePlugin<typeof definition>()
  const preferences = ctx.main(UpdaterPreferences)
  const updater = ctx.main(Updater)
  const [checking, setChecking] = createSignal(false)
  // Main's updater is not up yet, or this build is updated outside the app (for example by a package manager).
  const unavailable = () => updater.state() === undefined || updater.state()?.status === "disabled"

  const failed = (cause: unknown) => {
    if (ctx.signal.aborted) return

    showToast({
      title: ctx.t("common.requestFailed"),
      description: cause instanceof Error && cause.message ? cause.message : undefined,
    })
  }

  const check = () => {
    setChecking(true)
    void import("./actions")
      .then((actions) => actions.check(ctx, updater))
      .catch(failed)
      .finally(() => setChecking(false))
  }

  return (
    <Section quiet="updates" title={ctx.t("section.title")}>
      <Row title={ctx.t("autoCheck.title")} description={ctx.t("autoCheck.description")}>
        <Toggle
          quiet="updatesAutoCheck"
          label={ctx.t("autoCheck.title")}
          disabled={preferences.state() === undefined || unavailable()}
          checked={!unavailable() && (preferences.state()?.autoCheck ?? true)}
          onChange={(checked) => void preferences.setAutoCheck(checked).catch(failed)}
        />
      </Row>
      <Row
        title={ctx.t("check.title")}
        description={ctx.t(updater.state()?.status === "disabled" ? "check.unavailable" : "check.description")}
      >
        <Button quiet="updatesCheck" loading={checking()} disabled={unavailable()} onClick={check}>
          {ctx.t("action.checkNow")}
        </Button>
      </Row>
    </Section>
  )
}
