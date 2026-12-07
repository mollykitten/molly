// Reads the start-up times a packaged Molly writes into its logs, for `script/molly-startup-bench.ts`.
//
// main.log: the main process records epoch marks in `src/main/lifecycle/marks.ts` and prints them with "app starting" and
// "layers ready"; the window's "shownAt" and the service lines carry their own times.
// renderer.log: with `MOLLY_STARTUP_TRACE=1` the renderer writes `[startup] <mark> <epoch ms>` for every start mark
// (`startupMark` in the app package, `src/renderer/startup/trace.ts`).
//
// Every time is returned in ms after `t0`, the epoch ms at which the launch began.

// Everything a launch writes comes after it began, on the same clock; the slack only covers rounding.
const SLACK = 50

export const MAIN_MARKS = [
  "entry",
  "ready",
  "window",
  "served",
  "bundle",
  "onboarding",
  "logging",
  "storage",
  "init",
  "layers",
  "crash",
] as const

const SERVICE_LINES: readonly (readonly [string, string])[] = [
  ["service.ensure", "starting v2 background service"],
  ["service.starting", "v2 CLI background service starting"],
  ["service.ready", "v2 CLI background service ready"],
]

/**
 * The part of a main.log that belongs to the launch that began at `t0`, or undefined when there is none.
 *
 * A log folder is named by the second its launch began, so two launches within one second share a folder and the file holds
 * both; each starts with an "app starting" line carrying its own entry mark. The newest launch whose entry is not before
 * `t0` is the one asked for.
 */
export function launchOf(mainLog: string, t0: number): string | undefined {
  const parts = mainLog.split(/^(?=\[[^\]]+\] \[\w+\]\s+\(main\) app starting)/m)

  for (const part of parts.reverse()) {
    const entry = part.match(/\bentry: (\d{13})/)

    if (entry && Number(entry[1]) >= t0 - SLACK) return part
  }

  return undefined
}

/** Stage name to ms after the launch began. */
export type Stages = Record<string, number>

export function parseMainLog(text: string, t0: number) {
  const stages: Stages = {}

  for (const key of MAIN_MARKS) {
    const found = [...text.matchAll(new RegExp(`\\b${key}: (\\d{13})`, "g"))].at(-1)

    if (found) stages[`main.${key}`] = Number(found[1]) - t0
  }

  const shown = text.match(/shownAt: (\d{13})/)

  if (shown) stages["main.shown"] = Number(shown[1]) - t0

  const lines = text.split("\n")

  for (const [stage, needle] of SERVICE_LINES) {
    const line = lines.find((candidate) => candidate.includes(needle))
    const at = line?.match(/^\[(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d{3})\]/)

    // The log prints local time, like `new Date` of a string without a zone.
    if (at) stages[stage] = new Date(`${at[1]}T${at[2]}`).getTime() - t0
  }

  return stages
}

export function parseRendererLog(text: string, t0: number) {
  const stages: Stages = {}

  for (const line of text.split("\n")) {
    const found = line.match(/\[startup\] (\S+) (\d{13})\s*$/)

    // Marks of an earlier launch in the same folder are older than this launch.
    if (found && Number(found[2]) >= t0 - SLACK) stages[`mark.${found[1]}`] ??= Number(found[2]) - t0
  }

  return stages
}

export function median(values: readonly number[]) {
  if (values.length === 0) throw new Error("median of no values")
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1

  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2)
}

export type Run = { mode: string; n: number; stages: Record<string, number | undefined> }

const ORDER = [
  "main.entry",
  "main.ready",
  "main.window",
  "main.served",
  "main.bundle",
  "main.logging",
  "main.storage",
  "main.init",
  "main.layers",
  "main.shown",
  "service.ensure",
  "service.starting",
  "service.ready",
  "renderer.origin",
  "mark.renderer.entry",
  "fcp",
  "splash",
  "mark.splash",
  "splash.gone",
  "mark.renderer.rendered",
  "mark.plugin-servers.ready",
  "home.mounted",
  "mark.home",
  "home",
]

/** A markdown table of the medians (and the range) of each stage per mode. Stages with no value in any run are left out. */
export function summarize(label: string, runs: readonly Run[], modes: readonly string[]) {
  const names = [
    ...ORDER,
    ...new Set(runs.flatMap((run) => Object.keys(run.stages)).filter((name) => !ORDER.includes(name))).values(),
  ]

  const lines = [
    `## Startup: ${label} (${runs.length} runs, medians in ms after launch)`,
    "",
    "| stage | " + modes.map((mode) => `${mode} median | ${mode} min-max`).join(" | ") + " |",
    "|---|" + modes.map(() => "---:|---:|").join(""),
  ]

  for (const name of names) {
    const cells = modes.map((mode) => {
      const values = runs.flatMap((run) =>
        run.mode === mode && run.stages[name] !== undefined ? [run.stages[name]!] : [],
      )

      return values.length ? `${median(values)} | ${Math.min(...values)}-${Math.max(...values)}` : "- | -"
    })

    if (cells.every((cell) => cell === "- | -")) continue
    lines.push(`| ${name} | ${cells.join(" | ")} |`)
  }

  const failed = runs.filter((run) => run.stages.home === undefined)

  if (failed.length) {
    lines.push(
      "",
      `${failed.length} run(s) never reached the home screen: ${failed.map((run) => `${run.mode}-${run.n}`).join(", ")}`,
    )
  }

  return lines.join("\n") + "\n"
}
