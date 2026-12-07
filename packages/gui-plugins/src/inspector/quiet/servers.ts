import type { MollyPreview } from "@opencode/schema/molly-preview"
import type { Translate } from "../view"
import type { QuietInspectorModel, QuietServerRow } from "./model"

// The Servers section of the Quiet inspector, from what the preview plugin says of the project's launch files.

const FILES = { molly: ".molly/launch.json", claude: ".claude/launch.json" } as const

/** A problem of the launch files in the person's language. */
export const problemText = (t: Translate, problem: MollyPreview.Problem): string =>
  t(`servers.problem.${problem.code}`, {
    file: problem.file ?? "",
    name: problem.name ?? "",
    detail: problem.detail ?? "",
  })

const row = (
  t: Translate,
  item: MollyPreview.Running,
  handlers: { open?: (url: string) => void; stop?: (id: string) => void },
): QuietServerRow => {
  const live = item.state === "starting" || item.state === "ready"
  const meta = [t("servers.port", { port: item.port })]

  if (item.exitCode !== undefined && item.state === "failed") meta.push(t("servers.exit", { code: item.exitCode }))

  return {
    id: item.id,
    name: item.name,
    url: item.url,
    status: item.state,
    label: t(`servers.state.${item.state}`),
    meta: meta.join(" · "),
    onOpen: handlers.open ? () => handlers.open?.(item.url) : undefined,
    onStop: live && handlers.stop ? () => handlers.stop?.(item.id) : undefined,
  }
}

/**
 * The section, or nothing: a project with no launch file and nothing running has no trace of it.
 * - files nobody approved, or edited since, show the exact commands and one button; nothing runs until it is pressed;
 * - approved files list what runs, and say so when nothing does.
 */
export function quietServersSection(input: {
  t: Translate
  state: MollyPreview.State | undefined
  onApprove?: (hash: string) => void
  onOpen?: (url: string) => void
  onStop?: (id: string) => void
}): QuietInspectorModel["servers"] {
  const { t, state } = input

  if (!state) return undefined

  if (state.gate === "none" && state.running.length === 0 && state.problems.length === 0) return undefined

  const title = t("servers.title")
  const labels = { open: t("servers.open"), stop: t("servers.stop") }
  const items = state.running.map((item) => row(t, item, { open: input.onOpen, stop: input.onStop }))
  const waiting = state.gate === "unapproved" || state.gate === "changed"
  const hash = state.hash

  if (waiting && hash) {
    return {
      title,
      labels,
      approval: {
        ask: t(state.gate === "changed" ? "servers.approval.changed" : "servers.approval.new"),
        note: t("servers.approval.note"),
        commands: state.configs.map((config) => ({
          name: config.name,
          command: config.command,
          port: t("servers.port", { port: config.port }),
          file: FILES[config.source],
          problem: config.problem ? problemText(t, config.problem) : undefined,
        })),
        approve: {
          label: t("servers.approval.approve"),
          onSelect: input.onApprove ? () => input.onApprove?.(hash) : undefined,
        },
      },
      problems: state.problems.map((problem) => problemText(t, problem)),
      items,
    }
  }

  return {
    title,
    labels,
    problems: state.problems.map((problem) => problemText(t, problem)),
    items,
    empty: items.length === 0 && state.gate === "trusted" ? t("servers.empty") : undefined,
  }
}
