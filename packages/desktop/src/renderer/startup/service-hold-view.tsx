import { Button, EmptyState, Text } from "@molly/quiet-kit"
import { useLanguage } from "@opencode/app/desktop"
import { createSignal, Show } from "solid-js"
import type { ServiceHold } from "../api-types"
import "./service-hold.css"

/**
 * The kit's own notice and button. On the splash `service-hold.css` gives the root the splash's dark colors; in an open
 * window the app's own tokens apply. Restarting interrupts a running turn, and the text says so before the click.
 */
export default function ServiceHoldView(props: {
  hold: ServiceHold
  surface: "splash" | "app"
  mode: "light" | "dark"
  restart: () => Promise<void>
}) {
  const language = useLanguage()
  const [restarting, setRestarting] = createSignal(false)
  const reason = () => props.hold.reason ?? "busy"
  const differs = () => props.hold.differs ?? "version"

  return (
    <div class="q-root" data-component="startup-hold" data-surface={props.surface} data-th={props.mode}>
      <EmptyState
        title={language.t(`quiet.serviceHold.title.${reason()}`)}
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
        {language.t(`quiet.serviceHold.body.${reason()}.${differs()}`)}
        <Show when={props.hold.active !== null}>
          <Text as="div" size="caption" tone="muted">
            {language.t("quiet.serviceHold.active", { count: props.hold.active ?? 0 })}
          </Text>
        </Show>
        <Text as="div" size="caption" tone="muted">
          {language.t("quiet.serviceHold.warning")}
        </Text>
      </EmptyState>
    </div>
  )
}
