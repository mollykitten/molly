import electron from "electron"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Plugin } from "@opencode/plugin/gui/main"
import { DesignExport, type ExportPage } from "./contract"
import { build, target, type Renderer } from "./files"
import { mergePdf, renderService } from "./render"

const FILTERS: Record<"png" | "pdf" | "html" | "zip", Electron.FileFilter> = {
  png: { name: "PNG", extensions: ["png"] },
  pdf: { name: "PDF", extensions: ["pdf"] },
  html: { name: "HTML", extensions: ["html"] },
  zip: { name: "ZIP", extensions: ["zip"] },
}

/** Renders one artboard at a time, in the order asked: each render opens its own hidden window. */
function queue() {
  let tail: Promise<unknown> = Promise.resolve()

  return <T>(work: () => Promise<T>) => {
    const next = tail.then(work, work)
    tail = next.catch(() => undefined)

    return next
  }
}

const setup: Plugin.MainSetup = (ctx) => {
  const serial = queue()
  const render = renderService()
  // The folder the last export went to, for the next dialog in this run.
  let folder: string | undefined

  const renderer = (scale: number, transparent: boolean, signal: AbortSignal): Renderer => ({
    png: (page) =>
      serial(() => render.png(page, { scale, transparent, signal })).then((result) => ({
        data: result.data,
        errors: result.report.errors,
      })),
    pdf: (page) => serial(() => render.pdf(page, { signal })).then((result) => ({ data: result.data, errors: result.report.errors })),
    merge: (parts, title) => mergePdf(parts, title),
  })

  ctx.provide(DesignExport, {
    render: async (input, caller) => {
      const page: ExportPage = input.page

      if (input.format === "pdf") {
        const result = await serial(() => render.pdf(page, { signal: caller.signal }))

        return { data: Buffer.from(result.data).toString("base64"), scale: 1, errors: [...result.report.errors] }
      }

      const result = await serial(() =>
        render.png(page, { scale: input.scale, transparent: input.transparent, signal: caller.signal }),
      )

      return { data: Buffer.from(result.data).toString("base64"), scale: result.scale, errors: [...result.report.errors] }
    },

    save: async (input, caller) => {
      const proposed = target(input.kind, input.title, input.boards)
      const window = electron.BrowserWindow.fromId(caller.window) ?? undefined

      const options: Electron.SaveDialogOptions = {
        defaultPath: path.join(folder ?? electron.app.getPath("downloads"), proposed.name),
        filters: proposed.folder ? [] : [FILTERS[proposed.extension]],
        properties: ["createDirectory", "showOverwriteConfirmation"],
      }

      const pick = window ? await electron.dialog.showSaveDialog(window, options) : await electron.dialog.showSaveDialog(options)

      if (pick.canceled || !pick.filePath) return null

      let chosen = pick.filePath
      // The dialog asked about replacing the name as typed; a name the extension is added to afterwards was never asked
      // about, so it is only created, never replaced.
      const added = !proposed.folder && path.extname(chosen).toLowerCase() !== `.${proposed.extension}`

      if (added) chosen += `.${proposed.extension}`

      const { output, errors } = await build(input, renderer(input.scale, input.transparent, caller.signal))

      if (output.type === "file") {
        await writeFile(chosen, output.data, { flag: added ? "wx" : "w" })
      } else {
        await mkdir(chosen, { recursive: true })

        for (const file of output.files) await writeFile(path.join(chosen, file.name), file.data)
      }

      folder = path.dirname(chosen)
      ctx.log.write("info", "design export saved", { kind: input.kind, boards: input.boards.length, errors: errors.length })

      return { path: chosen, errors }
    },
  })
}

export default setup
