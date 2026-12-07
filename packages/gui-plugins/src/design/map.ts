import type { Design } from "@molly/plugin-design/rpc"
import { Schema } from "effect"
import type { StageCommand, StageControl, StageState } from "./bridge"
import type { SaveInput } from "./contract"
import type { QuietDesignControl, QuietDesignExport, QuietDesignModel } from "./quiet"

type Translate = (key: string, params?: Record<string, string | number>) => string

const isString = Schema.is(Schema.String)

const isNumberEditor = (editor: string) => editor === "number" || editor === "int" || editor === "float" || editor === "range"

/** One viewer control as a control of the panel; the viewer checks every value it is sent again. */
export function controlOf(control: StageControl, key: string, post: (command: StageCommand) => void): QuietDesignControl {
  const label = control.label ?? control.name
  const set = (value: string | number | boolean) => post({ type: "prop", key, name: control.name, value })
  const id = `${key}-${control.name}`.replace(/[^A-Za-z0-9_-]/g, "-")

  if (control.editor === "boolean") return { type: "toggle", id, label, value: control.value === true, onChange: set }

  if (control.editor === "color") {
    const options = (control.options ?? []).filter(isString)

    if (options.length > 0)
      return { type: "swatches", id, label, value: String(control.value), options, onChange: set }
  }

  if (isNumberEditor(control.editor)) {
    const value = Number(control.value)
    const min = control.min ?? 0
    const max = control.max ?? 100

    if (Number.isFinite(value) && max > min)
      return {
        type: "range",
        id,
        label,
        value,
        min,
        max,
        step: control.step ?? (control.editor === "int" ? 1 : max - min <= 10 ? 0.05 : 1),
        unit: control.unit,
        onChange: set,
      }
  }

  if ((control.editor === "select" || control.editor === "enum") && control.options?.length) {
    const options = control.options

    return {
      type: "choice",
      id,
      label,
      value: String(control.value),
      options: options.map(String),
      onChange: (value) => set(options.find((option) => String(option) === value) ?? value),
    }
  }

  return { type: "text", id, label, value: String(control.value), onChange: set }
}

/** "12:04" in the user's clock; empty for a date it cannot read. */
export function clock(iso: string): string {
  const date = new Date(iso)

  if (Number.isNaN(date.getTime())) return ""

  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })
}

export type ExportFormat = "png" | "pdf" | "html" | "zip"

/** What the user picked in the export popover. */
export type ExportChoice = {
  readonly format: ExportFormat
  readonly scope: "current" | "all"
  readonly scale: "1" | "2"
  readonly transparent: boolean
}

// File formats and scale factors read the same in every language.
const FORMATS = [
  { value: "png", label: "PNG" },
  { value: "pdf", label: "PDF" },
  { value: "html", label: "HTML" },
  { value: "zip", label: "ZIP" },
] as const

const SCALES = [
  { value: "1", label: "1×" },
  { value: "2", label: "2×" },
] as const

/** The artboard on the stage: the selected one, or the first while none is selected, as the panel's header shows it. */
export function stageBoard(stage: StageState | undefined) {
  const boards = stage?.boards ?? []

  return boards.find((board) => board.key === stage?.selected) ?? boards[0]
}

/** The artboards an export asks the server for: none named means all of them. */
export function exportBoards(choice: ExportChoice, selected: string | undefined) {
  if (choice.format === "html" || choice.format === "zip" || choice.scope === "all" || !selected) return undefined

  return [selected]
}

/** What the window asks main to save, from the popover's choice and the server's plan. */
export function saveInput(choice: ExportChoice, plan: Pick<Design.ExportPlan, "title" | "boards" | "viewer">): SaveInput {
  const request = { kind: choice.format, title: plan.title, boards: plan.boards, scale: Number(choice.scale), transparent: choice.transparent }

  // The IPC decodes an absent viewer, never an undefined one.
  if (plan.viewer === undefined) return request

  return { ...request, viewer: plan.viewer }
}

/** The export popover's model: the choices that apply to the format, and what the format holds. */
export function exportModel(input: {
  t: Translate
  choice: ExportChoice
  set: (change: Partial<ExportChoice>) => void
  busy: boolean
  run: () => void
}): QuietDesignExport {
  const { t, choice, set } = input
  const perBoard = choice.format === "png" || choice.format === "pdf"

  const note =
    choice.format === "png"
      ? t(choice.scope === "all" ? "export.note.png.all" : "export.note.png.current")
      : t(`export.note.${choice.format}`)

  return {
    title: t("export.title"),
    format: { label: t("export.format"), value: choice.format, options: FORMATS, onChange: (format) => set({ format }) },
    scope: perBoard
      ? {
          label: t("export.scope"),
          value: choice.scope,
          options: [
            { value: "current", label: t("export.scope.current") },
            { value: "all", label: t("export.scope.all") },
          ],
          onChange: (scope) => set({ scope }),
        }
      : undefined,
    scale:
      choice.format === "png"
        ? { label: t("export.scale"), value: choice.scale, options: SCALES, onChange: (scale) => set({ scale }) }
        : undefined,
    transparent:
      choice.format === "png"
        ? { label: t("export.transparent"), value: choice.transparent, onChange: (transparent) => set({ transparent }) }
        : undefined,
    note,
    action: { label: t("export.save"), busy: input.busy, onSelect: input.run },
  }
}

/**
 * The Quiet panel's model from what the viewer reports on its stage and what the server holds for the comments. Everything
 * the user reads comes through `t`; viewer and comment text is shown as text only.
 */
export function designModel(input: {
  t: Translate
  stage: StageState | undefined
  threads: readonly Design.Thread[]
  post: (command: StageCommand) => void
  send: (id: string) => void
  remove: (id: string) => void
  /** The export popover, or why Share is off: export needs the desktop app and a canvas of the project. */
  exporting?: QuietDesignExport | { unavailable: string }
}): QuietDesignModel {
  const { t, stage, post } = input
  const boards = stage?.boards ?? []
  const current = stageBoard(stage)
  const open = input.threads.filter((thread) => thread.status !== "resolved").length

  return {
    label: t("panel.label"),
    title: t("panel.title"),
    boards: {
      label: current?.title ?? t("board.none"),
      value: current?.key ?? "",
      options: boards.map((board) => ({ value: board.key, label: board.title })),
      description: t("board.label"),
      onSelect: (key) => post({ type: "select", key }),
    },
    play: stage?.playing
      ? { label: t("play"), onSelect: () => post({ type: "exit-play" }) }
      : stage?.interactive
        ? { label: t("play"), onSelect: () => post({ type: "play" }) }
        : { label: t("play"), disabled: true, title: t("play.disabled") },
    ...(input.exporting && "format" in input.exporting
      ? { share: { label: t("share") }, exporting: input.exporting }
      : { share: { label: t("share"), disabled: true, title: input.exporting?.unavailable ?? t("share.desktop") } }),
    tweaks: {
      title: t("tweaks.title"),
      empty: t("tweaks.empty"),
      controls: stage?.selected ? stage.controls.map((control) => controlOf(control, stage.selected!, post)) : [],
    },
    comments: {
      title: t("comments.title"),
      summary: t("comments.open", { count: open }),
      empty: t("comments.empty"),
      sendLabel: t("comments.send"),
      deleteLabel: t("comments.delete"),
      items: input.threads.map((thread) => ({
        id: thread.id,
        pin: thread.pin,
        meta: [thread.source === "local" ? t("comments.you") : t("comments.imported"), clock(thread.createdAt)]
          .filter(Boolean)
          .join(", "),
        status: thread.status,
        statusLabel: t(`comments.status.${thread.status}`),
        text: thread.text,
        reply: thread.reply ? `${t("comments.agent")} ${thread.reply}` : undefined,
        // Only the user's own comments go to the agent: one that came with the folder is not their request.
        onSend: thread.source === "local" && thread.status === "open" ? () => input.send(thread.id) : undefined,
        onDelete: thread.status === "open" ? () => input.remove(thread.id) : undefined,
      })),
    },
  }
}
