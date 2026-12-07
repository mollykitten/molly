import { For, Show } from "solid-js"
import type { MollySettings } from "@opencode/schema/molly-settings"
import { useLanguage } from "@/runtime/i18n/language"
import { CircleCheckIcon, CircleCrossIcon } from "@opencode/quiet-kit/icons"
import { Button, EmptyState, Footnote, Inline, Mono, Section, SettingsPage, Table, Td, Text, Th } from "@opencode/quiet-kit"
import type { BenchProps, BenchRunRow } from "./model"

const dollars = (value: number | null) => {
  if (value === null) return "-"

  return value === 0 ? "$0" : `$${value.toFixed(2)}`
}

const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`

const tokens = (value: number) => (value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value))

const seconds = (value: number) => `${Math.round(value)}s`

/**
 * Settings, Developer, Bench (screen 15): the runs under `$MOLLY_HOME/bench/runs` and two of them side by side, task by
 * task. It renders into the settings screen's `main`, which stacks its direct children.
 */
export function QuietBench(props: BenchProps) {
  const t = useLanguage().t

  const name = (id: string | undefined) => {
    const run = props.compare && (props.compare.a.id === id ? props.compare.a : props.compare.b)

    return run ? t("quiet.bench.runName", { label: run.label, prompt: t(`quiet.bench.promptName.${run.prompt}`) }) : ""
  }

  return (
    <SettingsPage
      page="bench"
      title={t("quiet.bench.title")}
      description={t("quiet.bench.description")}
      actions={
        <>
          <Button size="lg" disabled title={t("quiet.bench.cli")}>
            {t("quiet.bench.dryRun")}
          </Button>
          <Button size="lg" variant="primary" disabled title={t("quiet.bench.cli")} quiet="newRun">
            {t("quiet.bench.newRun")}
          </Button>
        </>
      }
    >
      <Section
        quiet="runsSection"
        title={t("quiet.bench.runs")}
        aside={<Mono tone="muted">{t("quiet.bench.runsMeta", { count: props.tasks, dir: props.dir })}</Mono>}
      >
        <Table fill roomy quiet="runsTable">
          <thead>
            <tr>
              <Th>{t("quiet.bench.run")}</Th>
              <Th>{t("quiet.bench.model")}</Th>
              <Th>{t("quiet.bench.prompt")}</Th>
              <Th>{t("quiet.bench.skills")}</Th>
              <Th end>{t("quiet.bench.passed")}</Th>
              <Th end>{t("quiet.bench.cost")}</Th>
              <Th end>{t("quiet.bench.time")}</Th>
              <Th>{t("quiet.bench.started")}</Th>
              <Th>{t("quiet.bench.compare")}</Th>
            </tr>
          </thead>
          <tbody>
            <For each={props.runs}>{(run) => <RunLine run={run} a={props.a} b={props.b} onPick={props.onPick} />}</For>
          </tbody>
        </Table>
        <Show when={props.runs.length === 0}>
          <EmptyState>{t("quiet.bench.empty", { dir: props.dir })}</EmptyState>
        </Show>
      </Section>

      <Section quiet="compareSection">
        {/* The comparison's heading: only a head, with the two runs' names beside the title. */}
        <Section
          quiet="compareHead"
          title={t("quiet.bench.compareTitle")}
          aside={
            <Show when={props.compare}>
              {(compare) => (
                <Inline gap={5} wrap>
                  <Text size="small" tone="muted">
                    <Mono tone="strong">A</Mono> {name(compare().a.id)}
                  </Text>
                  <Text size="small" tone="muted">
                    <Mono tone="strong">B</Mono> {name(compare().b.id)}
                  </Text>
                </Inline>
              )}
            </Show>
          }
        />
        <Show when={props.compare} fallback={<EmptyState>{props.compareError ?? t("quiet.bench.pick")}</EmptyState>}>
          {(compare) => (
            <>
              <Table fill roomy quiet="compareTable">
                <thead>
                  <tr>
                    <Th>{t("quiet.bench.task")}</Th>
                    <Th>A</Th>
                    <Th>B</Th>
                    <Th end>{t("quiet.bench.timeA")}</Th>
                    <Th end>{t("quiet.bench.timeB")}</Th>
                    <Th end>{t("quiet.bench.toolsA")}</Th>
                    <Th end>{t("quiet.bench.toolsB")}</Th>
                    <Th end>{t("quiet.bench.tokensA")}</Th>
                    <Th end>{t("quiet.bench.tokensB")}</Th>
                    <Th>{t("quiet.bench.verdictHead")}</Th>
                  </tr>
                </thead>
                <tbody>
                  <For each={compare().rows}>{(row) => <CompareLine row={row} />}</For>
                  <TotalLine totals={compare().totals} />
                </tbody>
              </Table>
              <Footnote quiet="compareFooter">
                <Inline gap={2} wrap justify="between">
                  <span>{t("quiet.bench.costs", { a: dollars(compare().a.costUsd), b: dollars(compare().b.costUsd) })}</span>
                  <span>{t("quiet.bench.totalsNote")}</span>
                </Inline>
              </Footnote>
            </>
          )}
        </Show>
      </Section>
    </SettingsPage>
  )
}

function RunLine(props: { run: BenchRunRow; a: string | undefined; b: string | undefined; onPick: BenchProps["onPick"] }) {
  const t = useLanguage().t
  const run = () => props.run

  const pick = (slot: "a" | "b") => {
    const pressed = () => (slot === "a" ? props.a : props.b) === run().id

    return (
      <Button
        size="sm"
        variant={pressed() ? "primary" : "secondary"}
        aria-pressed={pressed()}
        aria-label={t(slot === "a" ? "quiet.bench.useA" : "quiet.bench.useB")}
        onClick={() => props.onPick(slot, run().id)}
      >
        {slot === "a" ? "A" : "B"}
      </Button>
    )
  }

  return (
    <tr>
      <Td tone="strong">{run().label}</Td>
      <Td>{run().model === "" ? t("quiet.bench.noModel") : run().model}</Td>
      <Td>{run().prompt === "none" ? t("quiet.bench.promptNone") : run().prompt}</Td>
      <Td>{run().skills ? t("quiet.safety.on") : t("quiet.safety.off")}</Td>
      <Td end tone="strong">
        {run().passed} / {run().total}
      </Td>
      <Td end>{dollars(run().costUsd)}</Td>
      <Td end>{minutes(run().durationSec)}</Td>
      <Td tone="muted">{run().started}</Td>
      <Td>
        <Inline gap={1}>
          {pick("a")}
          {pick("b")}
        </Inline>
      </Td>
    </tr>
  )
}

/** A cell that says how a task went: an icon and a word in the tone of the verdict. */
function Result(props: { task: MollySettings.BenchTask | undefined }) {
  const t = useLanguage().t

  return (
    <Show when={props.task} fallback={<Td tone="muted">-</Td>}>
      {(task) => (
        <Td tone={task().pass ? "ok" : "danger"}>
          <Inline gap={1}>
            {task().pass ? <CircleCheckIcon size={13} /> : <CircleCrossIcon size={13} />}
            {task().pass ? t("quiet.bench.pass") : t("quiet.bench.fail")}
          </Inline>
        </Td>
      )}
    </Show>
  )
}

const VERDICT_TONE: Record<MollySettings.BenchVerdict, "ok" | "danger" | "muted"> = {
  "a-better": "danger",
  "b-better": "ok",
  same: "muted",
  "both-fail": "muted",
  "one-run": "muted",
}

function CompareLine(props: { row: MollySettings.BenchRow }) {
  const t = useLanguage().t
  const row = () => props.row

  const cell = <K extends keyof MollySettings.BenchTask>(side: "a" | "b", key: K, format: (value: number) => string) => {
    const task = row()[side]

    return task ? format(Number(task[key])) : "-"
  }

  return (
    <tr>
      <Td>
        <Mono>{row().task}</Mono>
      </Td>
      <Result task={row().a} />
      <Result task={row().b} />
      <Td end>{cell("a", "durationSec", seconds)}</Td>
      <Td end>{cell("b", "durationSec", seconds)}</Td>
      <Td end>{cell("a", "toolCalls", String)}</Td>
      <Td end>{cell("b", "toolCalls", String)}</Td>
      <Td end>{cell("a", "tokens", tokens)}</Td>
      <Td end>{cell("b", "tokens", tokens)}</Td>
      <Td tone={VERDICT_TONE[row().verdict]}>{t(`quiet.bench.verdict.${row().verdict}`)}</Td>
    </tr>
  )
}

function TotalLine(props: { totals: MollySettings.BenchCompare["totals"] }) {
  const t = useLanguage().t
  const totals = () => props.totals

  return (
    <tr data-total="">
      <Td>{t("quiet.bench.total", { count: totals().common })}</Td>
      <Td>
        {totals().aPassed} / {totals().common}
      </Td>
      <Td>
        {totals().bPassed} / {totals().common}
      </Td>
      <Td end>{seconds(totals().aDurationSec)}</Td>
      <Td end>{seconds(totals().bDurationSec)}</Td>
      <Td end>{totals().aToolCalls}</Td>
      <Td end>{totals().bToolCalls}</Td>
      <Td end>{tokens(totals().aTokens)}</Td>
      <Td end>{tokens(totals().bTokens)}</Td>
      <Td />
    </tr>
  )
}
