import { For, Show } from "solid-js"
import { EmptyState, Footnote, Inline, LinkButton, Meter, Notice, Section, SettingsPage, Stack, Table, Td, Text, Th } from "@molly/quiet-kit"
import type { UsageState } from "./client"
import { useTranslate } from "./data"
import { clock, dayLabel, formatDollars, metersOf, money, quietRows } from "./view"

export type UsageProps = {
  state: UsageState | undefined
  /** Why the server could not be read, when it could not. */
  failure?: string
  /** The window's clock, ms. */
  now: number
  retry(): void
  refresh(): void
  /** True while a refresh is out; the button waits. */
  refreshing?: boolean
  /** Opens Settings → Models, where the spend caps are. */
  openModels(): void
}

/**
 * Settings, Usage: how much of the subscription windows is left, what the keys have spent, what each session cost. The page
 * draws what the server reports (`MollyUsage.State`) and reads nothing itself; every meter is one component, whatever the
 * provider.
 */
export function QuietUsage(props: UsageProps) {
  const t = useTranslate()
  const dollars = (amount: number) => money(amount, formatDollars)

  return (
    <SettingsPage page="usage" title={t("quiet.usage.title")} description={t("quiet.usage.description")}>
      <Show
        when={props.state}
        fallback={
          <EmptyState
            tone={props.failure ? "error" : "loading"}
            action={
              <Show when={props.failure}>
                <LinkButton onClick={props.retry}>{t("quiet.settings.retry")}</LinkButton>
              </Show>
            }
          >
            {props.failure ? t("quiet.settings.unavailable", { reason: props.failure }) : t("quiet.settings.loading")}
          </EmptyState>
        }
      >
        {(state) => {
          const meters = () => metersOf(state(), props.now, t, clock, formatDollars)
          const silent = () => quietRows(state())

          return (
            <>
              <Section
                quiet="limitsSection"
                title={t("quiet.usage.limits.title")}
                description={t("quiet.usage.limits.description")}
                aside={
                  <Inline gap={4} align="baseline">
                    <Text size="small" tone="muted" mono>
                      {t("quiet.usage.updated", { time: clock.time(state().now) })}
                    </Text>
                    <LinkButton quiet="usageRefresh" onClick={props.refresh} disabled={props.refreshing} aria-busy={props.refreshing ? "true" : undefined}>
                      {t("quiet.usage.refresh")}
                    </LinkButton>
                  </Inline>
                }
              >
                <Stack gap={6}>
                  <For each={meters()}>
                    {(meter) => (
                      <Stack gap={2} quiet="usageMeter">
                        <Inline gap={3} align="baseline" justify="between">
                          <Text tone="strong">{meter.title}</Text>
                          <Text size="small" tone="faint">
                            {t(`quiet.usage.source.${meter.source}`)}
                          </Text>
                        </Inline>
                        <Meter quiet="usageBar" label={meter.title} valueText={meter.valueText} percent={meter.percent} level={meter.level} left={meter.left} right={meter.right} />
                      </Stack>
                    )}
                  </For>
                  <For each={silent()}>
                    {(row) => (
                      <Notice quiet="usageNotice" tone={row.state === "error" ? "warning" : "info"} wrap>
                        {row.state === "error" ? t("quiet.usage.error") : t("quiet.usage.unknown")}
                      </Notice>
                    )}
                  </For>
                  <Show when={meters().length === 0 && silent().length === 0}>
                    <Footnote>{t("quiet.usage.nolimits")}</Footnote>
                  </Show>
                </Stack>
              </Section>

              <Section
                quiet="spendSection"
                title={t("quiet.usage.spend.title")}
                description={t("quiet.usage.spend.description")}
                aside={
                  <LinkButton quiet="usageCaps" onClick={props.openModels}>
                    {t("quiet.usage.spend.caps")}
                  </LinkButton>
                }
              >
                <Stack gap={6}>
                  <Inline gap={6}>
                    <Stack gap={1}>
                      <Text size="small" tone="muted">
                        {t("quiet.usage.spend.today")}
                      </Text>
                      <Text tone="strong" mono quiet="usageToday">
                        {dollars(state().today)}
                      </Text>
                    </Stack>
                    <Stack gap={1}>
                      <Text size="small" tone="muted">
                        {t("quiet.usage.spend.month")}
                      </Text>
                      <Text tone="strong" mono quiet="usageMonth">
                        {dollars(state().month)}
                      </Text>
                    </Stack>
                  </Inline>
                  <Footnote>{t("quiet.usage.spend.capsHint")}</Footnote>
                </Stack>
              </Section>

              <Section quiet="daysSection" title={t("quiet.usage.days.title")}>
                <Show when={state().days.length > 0} fallback={<Footnote>{t("quiet.usage.days.empty")}</Footnote>}>
                  <Table fill quiet="daysTable">
                    <thead>
                      <tr>
                        <Th>{t("quiet.usage.days.day")}</Th>
                        <Th end>{t("quiet.usage.days.spent")}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={state().days}>
                        {(day) => (
                          <tr>
                            <Td>{dayLabel(day.day)}</Td>
                            <Td end tone="strong">
                              {dollars(day.cost)}
                            </Td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </Table>
                </Show>
              </Section>

              <Section quiet="sessionsSection" title={t("quiet.usage.sessions.title")}>
                <Show when={state().sessions.length > 0} fallback={<Footnote>{t("quiet.usage.days.empty")}</Footnote>}>
                  <Table fill roomy quiet="sessionsTable">
                    <thead>
                      <tr>
                        <Th>{t("quiet.usage.sessions.session")}</Th>
                        <Th>{t("quiet.usage.sessions.last")}</Th>
                        <Th end>{t("quiet.usage.sessions.spent")}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={state().sessions}>
                        {(session) => (
                          <tr>
                            <Td>{session.title ?? t("quiet.usage.sessions.untitled")}</Td>
                            <Td tone="muted">{`${dayLabel(localDay(session.at))} ${clock.time(session.at)}`}</Td>
                            <Td end tone="strong">
                              {dollars(session.cost)}
                            </Td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </Table>
                </Show>
              </Section>
            </>
          )
        }}
      </Show>
    </SettingsPage>
  )
}

const pad = (value: number) => String(value).padStart(2, "0")

/** The local `YYYY-MM-DD` of a time, the key `dayLabel` reads. */
const localDay = (ms: number) => {
  const date = new Date(ms)

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
