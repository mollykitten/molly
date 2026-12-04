import { For } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettings } from "@/settings/model"
import { Row, SectionHead, Switch } from "./parts"
import "./settings.css"

// Notifications, the last block of Appearance: which turns of a session reach the notification center, and whether a
// sound goes with them. Presentational: `QuietNotificationsSection` below feeds it from the real settings.

export type QuietNotificationRow = {
  /** The `data-quiet` of the switch, which e2e finds it by. */
  quiet: string
  title: string
  hint: string
  checked: boolean
  onChange: (checked: boolean) => void
}

export function QuietNotifications(props: { title: string; hint: string; rows: readonly QuietNotificationRow[] }) {
  return (
    <section class="qs-section qs-interface" data-quiet="notificationsSection">
      <SectionHead title={props.title} hint={props.hint} />

      <For each={props.rows}>
        {(row) => (
          <Row title={row.title} hint={row.hint}>
            <Switch label={row.title} checked={row.checked} onChange={row.onChange} quiet={row.quiet} />
          </Row>
        )}
      </For>
    </section>
  )
}

export function QuietNotificationsSection() {
  const t = useLanguage().t
  const settings = useSettings()

  return (
    <QuietNotifications
      title={t("quiet.settings.notifications.title")}
      hint={t("quiet.settings.notifications.hint")}
      rows={[
        {
          quiet: "notifyFinished",
          title: t("quiet.settings.notifications.finished.title"),
          hint: t("quiet.settings.notifications.finished.hint"),
          get checked() {
            return settings.notifications.agent()
          },
          onChange: settings.notifications.setAgent,
        },
        {
          // Approvals (sandbox requests among them) and questions are one switch: both wait on the person.
          quiet: "notifyAttention",
          title: t("quiet.settings.notifications.attention.title"),
          hint: t("quiet.settings.notifications.attention.hint"),
          get checked() {
            return settings.notifications.permissions() || settings.notifications.questions()
          },
          onChange: (on) => {
            settings.notifications.setPermissions(on)
            settings.notifications.setQuestions(on)
          },
        },
        {
          quiet: "notifyFailed",
          title: t("quiet.settings.notifications.failed.title"),
          hint: t("quiet.settings.notifications.failed.hint"),
          get checked() {
            return settings.notifications.errors()
          },
          onChange: settings.notifications.setErrors,
        },
        {
          quiet: "notifyNames",
          title: t("quiet.settings.notifications.names.title"),
          hint: t("quiet.settings.notifications.names.hint"),
          get checked() {
            return settings.notifications.showNames() !== false
          },
          onChange: settings.notifications.setShowNames,
        },
        {
          // One switch for the four per-kind sounds upstream kept apart; each keeps its own sound.
          quiet: "notifySound",
          title: t("quiet.settings.notifications.sound.title"),
          hint: t("quiet.settings.notifications.sound.hint"),
          get checked() {
            const sounds = settings.sounds

            return (
              sounds.agentEnabled() ||
              sounds.permissionsEnabled() ||
              sounds.questionsEnabled() ||
              sounds.errorsEnabled()
            )
          },
          onChange: (on) => {
            settings.sounds.setAgentEnabled(on)
            settings.sounds.setPermissionsEnabled(on)
            settings.sounds.setQuestionsEnabled(on)
            settings.sounds.setErrorsEnabled(on)
          },
        },
      ]}
    />
  )
}
