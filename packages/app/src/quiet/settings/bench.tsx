import { For, Show } from "solid-js"
import type { MollySettings } from "@opencode/schema/molly-settings"
import { useLanguage } from "@/runtime/i18n/language"
import { CircleCheckIcon, CircleCrossIcon } from "../shell/icons"
import type { BenchProps, BenchRunRow } from "./model"
import { Mono, Th } from "./parts"
import "./settings.css"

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
    <div class="qs-page" data-page="bench">
      <div class="qs-bench-head" data-quiet="intro">
        <div class="qs-intro">
          <h1>{t("quiet.bench.title")}</h1>
          <div>{t("quiet.bench.description")}</div>
        </div>
        <div class="qs-bench-buttons">
          <button type="button" data-kind="outline" disabled title={t("quiet.bench.cli")}>
            {t("quiet.bench.dryRun")}
          </button>
          <button type="button" data-kind="primary" disabled title={t("quiet.bench.cli")} data-quiet="newRun">
            {t("quiet.bench.newRun")}
          </button>
        </div>
      </div>

      <section class="qs-section" data-gap="10" data-quiet="runsSection">
        <div class="qs-bench-title">
          <h2>{t("quiet.bench.runs")}</h2>
          <span class="qs-tn">{t("quiet.bench.runsMeta", { count: props.tasks, dir: props.dir })}</span>
        </div>
        <div class="qs-table-wrap">
          <table class="qs-table qs-tn" data-fill="" data-bench="" data-quiet="runsTable" data-min="760">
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
          </table>
          <Show when={props.runs.length === 0}>
            <div class="qs-empty">{t("quiet.bench.empty", { dir: props.dir })}</div>
          </Show>
        </div>
      </section>

      <section class="qs-section" data-gap="12" data-quiet="compareSection">
        <div class="qs-log-head" data-bench="" data-quiet="compareHead">
          <h2>{t("quiet.bench.compareTitle")}</h2>
          <Show when={props.compare}>
            {(compare) => (
              <div class="qs-legend">
                <span>
                  <Mono tone="strong">A</Mono> {name(compare().a.id)}
                </span>
                <span>
                  <Mono tone="strong">B</Mono> {name(compare().b.id)}
                </span>
              </div>
            )}
          </Show>
        </div>
        <Show
          when={props.compare}
          fallback={<div class="qs-empty">{props.compareError ?? t("quiet.bench.pick")}</div>}
        >
          {(compare) => (
            <>
              <div class="qs-table-wrap">
                <table class="qs-table qs-tn" data-fill="" data-bench="" data-quiet="compareTable" data-min="920">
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
                </table>
              </div>
              <div class="qs-foot" data-quiet="compareFooter">
                <span class="qs-tn">
                  {t("quiet.bench.costs", { a: dollars(compare().a.costUsd), b: dollars(compare().b.costUsd) })}
                </span>
                <span>{t("quiet.bench.totalsNote")}</span>
              </div>
            </>
          )}
        </Show>
      </section>
    </div>
  )
}

function RunLine(props: { run: BenchRunRow; a: string | undefined; b: string | undefined; onPick: BenchProps["onPick"] }) {
  const t = useLanguage().t
  const run = () => props.run

  const pick = (slot: "a" | "b") => (
    <button
      type="button"
      aria-pressed={(slot === "a" ? props.a : props.b) === run().id}
      aria-label={t(slot === "a" ? "quiet.bench.useA" : "quiet.bench.useB")}
      onClick={() => props.onPick(slot, run().id)}
    >
      {slot === "a" ? "A" : "B"}
    </button>
  )

  return (
    <tr>
      <td data-strong="">{run().label}</td>
      <td>{run().model === "" ? t("quiet.bench.noModel") : run().model}</td>
      <td>{run().prompt === "none" ? t("quiet.bench.promptNone") : run().prompt}</td>
      <td>{run().skills ? t("quiet.safety.on") : t("quiet.safety.off")}</td>
      <td data-end="" data-strong="">
        {run().passed} / {run().total}
      </td>
      <td data-end="">{dollars(run().costUsd)}</td>
      <td data-end="">{minutes(run().durationSec)}</td>
      <td data-muted="">{run().started}</td>
      <td data-pick="">
        <span class="qs-pick">
          {pick("a")}
          {pick("b")}
        </span>
      </td>
    </tr>
  )
}

function Result(props: { task: MollySettings.BenchTask | undefined }) {
  const t = useLanguage().t

  return (
    <Show when={props.task} fallback={<span class="qs-muted">-</span>}>
      {(task) => (
        <span class="qs-verdict" data-tone={task().pass ? "ok" : "del"}>
          {task().pass ? <CircleCheckIcon size={13} /> : <CircleCrossIcon size={13} />}
          {task().pass ? t("quiet.bench.pass") : t("quiet.bench.fail")}
        </span>
      )}
    </Show>
  )
}

const VERDICT_TONE: Record<MollySettings.BenchVerdict, "ok" | "del" | "muted"> = {
  "a-better": "del",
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
      <td>
        <Mono tone="soft">{row().task}</Mono>
      </td>
      <td>
        <Result task={row().a} />
      </td>
      <td>
        <Result task={row().b} />
      </td>
      <td data-end="">{cell("a", "durationSec", seconds)}</td>
      <td data-end="">{cell("b", "durationSec", seconds)}</td>
      <td data-end="">{cell("a", "toolCalls", String)}</td>
      <td data-end="">{cell("b", "toolCalls", String)}</td>
      <td data-end="">{cell("a", "tokens", tokens)}</td>
      <td data-end="">{cell("b", "tokens", tokens)}</td>
      <td data-tone={VERDICT_TONE[row().verdict]}>{t(`quiet.bench.verdict.${row().verdict}`)}</td>
    </tr>
  )
}

function TotalLine(props: { totals: MollySettings.BenchCompare["totals"] }) {
  const t = useLanguage().t
  const totals = () => props.totals

  return (
    <tr data-total="">
      <td>{t("quiet.bench.total", { count: totals().common })}</td>
      <td>
        {totals().aPassed} / {totals().common}
      </td>
      <td>
        {totals().bPassed} / {totals().common}
      </td>
      <td data-end="">{seconds(totals().aDurationSec)}</td>
      <td data-end="">{seconds(totals().bDurationSec)}</td>
      <td data-end="">{totals().aToolCalls}</td>
      <td data-end="">{totals().bToolCalls}</td>
      <td data-end="">{tokens(totals().aTokens)}</td>
      <td data-end="">{tokens(totals().bTokens)}</td>
      <td />
    </tr>
  )
}
