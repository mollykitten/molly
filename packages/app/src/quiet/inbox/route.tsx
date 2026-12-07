import { Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { createQuietInbox } from "../adapter/inbox-screen"
import { useQuietData } from "../shell/data"
import { useQuietScreen, useQuietTopbar } from "../shell/layout"
import { QuietInboxPage } from "./screen"

/** The Inbox screen in the Quiet shell (`/inbox`): the sidebar's Inbox opens it. */
export function QuietInboxRoute() {
  const language = useLanguage()
  const data = useQuietData()

  useQuietScreen(() => "inbox")

  useQuietTopbar(() => ({ type: "title", text: language.t("quiet.inboxScreen.title") }))

  return (
    <Show when={data}>
      {(shared) => {
        const inbox = createQuietInbox({ inbox: shared().inbox, store: shared().store, controller: shared().controller })

        return <QuietInboxPage model={inbox.model()} />
      }}
    </Show>
  )
}
