import { useNavigate } from "@solidjs/router"
import { Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { createQuietAutomations } from "../adapter/automations"
import { useQuietData } from "../shell/data"
import { useQuietAside, useQuietScreen, useQuietTopbar } from "../shell/layout"
import { QuietAutomations, QuietInbox } from "./screen"

/**
 * The automations screen in the Quiet shell (mockup 14): the engine's automations restyled, the little board of their
 * runs, and the inbox as the aside. Creating an automation opens the upstream flow (a draft with `/automation`).
 */
export function QuietAutomationsRoute() {
  const language = useLanguage()
  const data = useQuietData()
  const navigate = useNavigate()

  return (
    <Show when={data}>
      {(shared) => {
        const automations = createQuietAutomations({
          store: shared().store,
          waiting: shared().waiting,
          controller: shared().controller,
        })

        useQuietScreen(() => "automations")

        useQuietTopbar(() => ({
          type: "title",
          text: language.t("quiet.automations.title"),
          action: automations.canCreate()
            ? { label: language.t("quiet.automations.new"), onSelect: automations.newAutomation }
            : undefined,
        }))

        // One element, made once: its model is a reactive getter, so the inbox updates in place.
        const inbox = (
          <QuietInbox
            model={{
              get unread() {
                return automations.inbox().unread
              },
              get items() {
                return automations.inbox().items
              },
              onDismissAll: () => automations.inbox().onDismissAll(),
            }}
            onOpenInbox={() => navigate("/inbox")}
          />
        )

        useQuietAside(() => inbox)

        return (
          <QuietAutomations
            status={automations.status()}
            model={{
              get active() {
                return automations.model().active
              },
              get paused() {
                return automations.model().paused
              },
              get next() {
                return automations.model().next
              },
              get rows() {
                return automations.model().rows
              },
              get columns() {
                return automations.model().columns
              },
            }}
          />
        )
      }}
    </Show>
  )
}
