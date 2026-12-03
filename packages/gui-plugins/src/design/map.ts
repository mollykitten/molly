import type { Design } from "@opencode/plugin-design/rpc"
import { Schema } from "effect"
import type { StageCommand, StageControl, StageState } from "./bridge"
import type { QuietDesignControl, QuietDesignModel } from "./quiet"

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
}): QuietDesignModel {
  const { t, stage, post } = input
  const boards = stage?.boards ?? []
  const current = boards.find((board) => board.key === stage?.selected) ?? boards[0]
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
    share: { label: t("share"), disabled: true, title: t("share.soon") },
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
