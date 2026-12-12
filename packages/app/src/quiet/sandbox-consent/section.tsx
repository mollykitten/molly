import { createSignal, For, Show } from "solid-js"
import { Button, Card, Notice, Row, Section } from "@molly/quiet-kit"
import { WarningIcon } from "@molly/quiet-kit/icons"
import { useLanguage } from "@/runtime/i18n/language"
import type { Consent } from "./model"

export type SandboxServerRow = {
  key: string
  name: string
  consent: Consent
  busy: boolean
  error?: string
  allow: () => void
  withdraw: () => void
}

/**
 * Settings, Servers: the connected servers whose system has no sandbox, what happens to commands on each, and the way to
 * change it. Allowing asks first, in the words of the notice; withdrawing is one click. With no such server it draws nothing.
 */
export function QuietSandboxSection(props: { servers: readonly SandboxServerRow[] }) {
  const t = useLanguage().t
  const [asking, setAsking] = createSignal<string>()
  // Rows are held by their server, so a row keeps its place while its words change.
  const keys = () => props.servers.map((server) => server.key)
  const find = (key: string) => props.servers.find((server) => server.key === key)

  return (
    <Show when={props.servers.length > 0}>
      <Section
        quiet="serversSandbox"
        title={t("quiet.consent.section.title")}
        description={t("quiet.consent.section.description")}
      >
        <For each={keys()}>
          {(key) => (
            <Show when={find(key)}>
              {(server) => (
                <>
                  <Row
                    quiet="serversSandboxRow"
                    data-server={server().name}
                    title={<bdi>{server().name}</bdi>}
                    description={t(`quiet.consent.state.${server().consent}`)}
                  >
                    <Show
                      when={server().consent === "allowed"}
                      fallback={
                        <Button
                          size="sm"
                          aria-label={t("quiet.consent.open.label", { name: server().name })}
                          disabled={server().busy || asking() === key}
                          onClick={() => setAsking(key)}
                        >
                          {t("quiet.consent.open")}
                        </Button>
                      }
                    >
                      <Button
                        size="sm"
                        aria-label={t("quiet.consent.withdraw.label", { name: server().name })}
                        loading={server().busy}
                        onClick={() => {
                          setAsking(undefined)
                          server().withdraw()
                        }}
                      >
                        {t("quiet.consent.withdraw")}
                      </Button>
                    </Show>
                  </Row>
                  <Show when={asking() === key && server().consent === "ask"}>
                    <Card tone="warn" role="alertdialog" aria-label={t("quiet.consent.title", { name: server().name })}>
                      <Notice
                        tone="warning"
                        icon={<WarningIcon size={14} />}
                        title={t("quiet.consent.title", { name: server().name })}
                        actions={
                          <>
                            <Button
                              variant="danger"
                              onClick={() => {
                                setAsking(undefined)
                                server().allow()
                              }}
                            >
                              {t("quiet.consent.allow")}
                            </Button>
                            <Button onClick={() => setAsking(undefined)}>{t("common.cancel")}</Button>
                          </>
                        }
                      >
                        {t("quiet.consent.body")}
                      </Notice>
                    </Card>
                  </Show>
                  <Show when={server().error}>
                    {(reason) => <Notice tone="danger">{t("quiet.safety.error.write", { reason: reason() })}</Notice>}
                  </Show>
                </>
              )}
            </Show>
          )}
        </For>
      </Section>
    </Show>
  )
}
