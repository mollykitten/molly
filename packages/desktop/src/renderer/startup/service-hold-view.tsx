import { Button, EmptyState } from "@molly/quiet-kit"
import { useLanguage } from "@opencode/app/desktop"
import { createSignal } from "solid-js"
import "./service-hold.css"

/** The kit's own notice and button on the splash's dark ground; `service-hold.css` gives the root the colors it needs. */
export default function ServiceHoldView(props: { restart: () => Promise<void> }) {
  const language = useLanguage()
  const [restarting, setRestarting] = createSignal(false)

  return (
    <div class="q-root" data-component="startup-hold" data-th="dark">
      <EmptyState
        title={language.t("quiet.serviceHold.title")}
        action={
          <Button
            size="sm"
            loading={restarting()}
            onClick={() => {
              setRestarting(true)
              void props.restart().catch(() => setRestarting(false))
            }}
          >
            {language.t("quiet.serviceHold.restart")}
          </Button>
        }
      >
        {language.t("quiet.serviceHold.body")}
      </EmptyState>
    </div>
  )
}
