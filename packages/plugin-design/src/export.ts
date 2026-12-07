export * as DesignExport from "./export.js"

import type { Tool } from "@opencode/schema/tool"
import { constants } from "node:fs"
import { mkdir, open, realpath } from "node:fs/promises"
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path"
import { exportBoards, exportErrors, exportName } from "../canvas/src/export.js"
import type { RenderJob } from "./rpc.js"

/** A window's answer to a render job. */
export interface Answer {
  readonly data?: string
  readonly scale?: number
  readonly errors?: readonly string[]
  readonly error?: string
}

/** Why a job got no picture: nobody took it, or the window that took it never answered. */
export type Outcome =
  | { readonly type: "answer"; readonly answer: Answer }
  | { readonly type: "unclaimed" }
  | { readonly type: "timeout" }

interface Pending {
  readonly job: RenderJob
  claimed: boolean
  readonly settle: (outcome: Outcome) => void
}

/**
 * The render jobs of `design_export` waiting for a desktop window. The plugin announces a job with the `render` event;
 * the first window that asks for it with `job` takes it, the others get null, and its `rendered` settles the call.
 */
export function queue(options: { claimMs?: number; answerMs?: number } = {}) {
  const pending = new Map<string, Pending>()
  const claimMs = options.claimMs ?? 10_000
  const answerMs = options.answerMs ?? 90_000

  return {
    /** Announces a job with `announce` and waits for its outcome. */
    request(job: RenderJob, announce: (requestID: string) => Promise<void> | void, signal?: AbortSignal) {
      const requestID = crypto.randomUUID()

      return new Promise<Outcome>((resolveOutcome) => {
        const timers: ReturnType<typeof setTimeout>[] = []
        const settle = (outcome: Outcome) => {
          if (!pending.delete(requestID)) return
          timers.forEach(clearTimeout)
          signal?.removeEventListener("abort", abort)
          resolveOutcome(outcome)
        }
        const abort = () => settle({ type: "answer", answer: { error: "The tool call was cancelled." } })
        const entry: Pending = { job, claimed: false, settle }

        pending.set(requestID, entry)
        signal?.addEventListener("abort", abort, { once: true })
        if (signal?.aborted) return abort()
        timers.push(setTimeout(() => !entry.claimed && settle({ type: "unclaimed" }), claimMs))
        timers.push(setTimeout(() => settle({ type: "timeout" }), answerMs))
        Promise.resolve(announce(requestID)).catch(() => settle({ type: "unclaimed" }))
      })
    },
    /** The job for the first window that asks; null for any other, or for a job that is gone. */
    take(requestID: string): RenderJob | null {
      const entry = pending.get(requestID)

      if (!entry || entry.claimed) return null
      entry.claimed = true

      return entry.job
    },
    /** Settles a taken job. False when there is no such job or nobody took it. */
    answer(requestID: string, answer: Answer) {
      const entry = pending.get(requestID)

      if (!entry || !entry.claimed) return false
      entry.settle({ type: "answer", answer })

      return true
    },
    get size() {
      return pending.size
    },
  }
}

export type Queue = ReturnType<typeof queue>

/** The largest PNG handed to the model as a picture, and its largest side in pixels. */
export const MAX_ATTACH_BYTES = 5 * 1024 * 1024
export const MAX_ATTACH_SIDE = 8000

const formatOf = (value: unknown) => (value === "pdf" ? "pdf" : "png")

/** The scale of a PNG: 0.25 to 4, 1 when absent or not a number. */
export function scaleOf(value: unknown) {
  const number = typeof value === "number" ? value : Number(value)

  return Number.isFinite(number) && number > 0 ? Math.min(4, Math.max(0.25, number)) : 1
}

/** An artboard named by its file or its title; the first one in canvas order when nothing is named. */
export function pickBoard<B extends { key: string; title: string }>(boards: readonly B[], name: unknown) {
  if (typeof name !== "string" || !name.trim()) return boards[0]
  const wanted = name.trim()
  const lower = wanted.toLowerCase()

  return (
    boards.find((board) => board.key === wanted) ??
    boards.find((board) => board.key.toLowerCase() === lower || board.key.toLowerCase() === `${lower}.dc.html`) ??
    boards.find((board) => board.title.toLowerCase() === lower)
  )
}

/** Where the file goes: `path` against the project directory, else `.state/exports/` of the canvas; the extension follows the format. */
export function outputPath(input: {
  path: unknown
  root: string
  directory: string
  key: string
  format: "png" | "pdf"
}) {
  const ext = `.${input.format}`

  if (typeof input.path === "string" && input.path.trim()) {
    const raw = input.path.trim()
    const absolute = isAbsolute(raw) ? raw : resolve(input.directory, raw)

    return extname(absolute).toLowerCase() === ext ? absolute : `${absolute}${ext}`
  }

  return join(input.root, ".state", "exports", `${exportName(input.key)}${ext}`)
}

/**
 * `file` with every folder that exists resolved through its links. When a folder on the way is a link, the file lands
 * somewhere else than its text says, and the permission is asked again for where it really goes.
 */
export async function realTarget(file: string) {
  const rest: string[] = []
  let dir = dirname(file)

  for (;;) {
    const real = await realpath(dir).catch(() => undefined)

    if (real !== undefined) return join(real, ...rest.reverse(), basename(file))
    const parent = dirname(dir)

    if (parent === dir) return file
    rest.push(basename(dir))
    dir = parent
  }
}

/** Writes `bytes` to `file`, refusing a link in its place: the file is what the permission was asked for. */
async function writeOwn(file: string, bytes: Uint8Array) {
  const handle = await open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644)

  try {
    await handle.writeFile(bytes)
  } finally {
    await handle.close()
  }
}

const size = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`

/** A `design_export` call ready to render: what to render and where the file goes. */
export interface Prepared {
  readonly job: RenderJob
  readonly file: string
}

/**
 * Reads the call: the canvas, the artboard, the format and the output file. A string is the tool's answer (`ERROR …`),
 * given without rendering anything.
 */
export function prepare(input: {
  readonly args: Record<string, unknown>
  /** The canvas folder. */
  readonly root: string
  /** The session's directory, which a relative `path` is resolved against. */
  readonly directory: string
  /** The runtime's text, inlined into the render document. */
  readonly support: string
}): Prepared | string {
  const format = formatOf(input.args.format)
  const scale = format === "png" ? scaleOf(input.args.scale) : 1
  const transparent = format === "png" && input.args.transparent === true

  let plan: ReturnType<typeof exportBoards>
  try {
    plan = exportBoards({ canvasDir: input.root, support: input.support })
  } catch (error) {
    return `ERROR the canvas cannot be exported: ${exportErrors(error).slice(0, 8).join("; ")}. Run design_check and fix the errors.`
  }
  if (plan.boards.length === 0) return "ERROR the canvas has no artboards yet."

  const board = pickBoard(plan.boards, input.args.board)
  if (!board)
    return `ERROR no artboard "${String(input.args.board)}". Artboards: ${plan.boards.map((item) => `${item.key} ("${item.title}")`).join(", ")}.`

  const file = outputPath({
    path: input.args.path,
    root: input.root,
    directory: input.directory,
    key: board.key,
    format,
  })

  return { job: { format, scale, transparent, board }, file }
}

/** Writes the rendered file and words the answer; a PNG also goes to the model as a picture when it is not too large. */
export async function complete(
  prepared: Prepared,
  outcome: Outcome,
  directory: string,
): Promise<string | Tool.Content[]> {
  const { job, file } = prepared
  const { board, format, scale } = job

  if (outcome.type === "unclaimed")
    return "ERROR no Molly desktop window took the render: design_export needs the Molly desktop app open and connected to this server. The canvas files are fine; design_check still works."
  if (outcome.type === "timeout")
    return "ERROR the desktop took the render but did not finish it in time. Try a smaller scale, or check the artboard with design_check."
  const answer = outcome.answer
  if (answer.error || !answer.data)
    return `ERROR the artboard could not be rendered: ${answer.error ?? "the desktop sent no file"}`

  const bytes = Buffer.from(answer.data, "base64")
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeOwn(file, bytes)
  } catch (error) {
    return `ERROR the file could not be written: ${String((error as { message?: unknown })?.message ?? error)}`
  }

  const shown = relative(directory, file)
  const where = shown && !shown.startsWith("..") && !isAbsolute(shown) ? shown : file
  const usedScale = answer.scale ?? scale
  const pixels = `${Math.round(board.width * usedScale)}×${Math.round(board.height * usedScale)}`
  const lines = [
    format === "png"
      ? `Saved ${where}: PNG of "${board.title}" (${board.key}), ${pixels} px at ${usedScale}×, ${size(bytes.byteLength)}.`
      : `Saved ${where}: PDF of "${board.title}" (${board.key}), ${board.paper ? `${board.paper.toUpperCase()} paper` : `one ${board.width}×${board.height} px page`}, ${size(bytes.byteLength)}.`,
  ]
  if (usedScale < scale) lines.push(`The artboard is large, so the scale was lowered to ${usedScale}×.`)
  if (answer.errors?.length) lines.push(`The artboard showed errors while it rendered: ${answer.errors.join("; ")}`)

  if (format === "pdf") return lines.join("\n")

  const side = Math.max(board.width, board.height) * usedScale
  if (bytes.byteLength > MAX_ATTACH_BYTES || side > MAX_ATTACH_SIDE) {
    lines.push("The picture is too large to show here; export it at a smaller scale to look at it.")
    return lines.join("\n")
  }
  lines.push("The picture below is the artboard as rendered: check it against what you meant to draw.")

  return [
    { type: "text", text: lines.join("\n") },
    {
      type: "file",
      uri: `data:image/png;base64,${answer.data}`,
      mime: "image/png",
      name: `${exportName(board.key)}.png`,
    },
  ]
}
