import electron from "electron"
import { readFile, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import path from "node:path"
import { mergePdf, RENDER_BUDGET_MS, renderService, type RenderPage } from "./render"

// The Electron main process of `render.test.ts`: renders the pages the test built (real render documents of a canvas)
// with the desktop's own renderer, writes the files next to the input, and prints one JSON line about them.

/** Distinct colors among a sample of pixels, and the alpha of two corners: blank or not, transparent or not. */
function inspect(data: Uint8Array) {
  const image = electron.nativeImage.createFromBuffer(Buffer.from(data))
  const { width, height } = image.getSize()
  const bitmap = image.toBitmap()
  const colors = new Set<string>()

  for (let y = 0; y < height; y += Math.max(1, Math.floor(height / 40)))
    for (let x = 0; x < width; x += Math.max(1, Math.floor(width / 40))) {
      const at = (y * width + x) * 4

      colors.add(`${bitmap[at]},${bitmap[at + 1]},${bitmap[at + 2]},${bitmap[at + 3]}`)
    }

  // The bottom-left pixel: below the demo artboards' painted block, where nothing paints.
  const bottom = ((height - 1) * width) * 4

  return { width, height, colors: colors.size, topAlpha: bitmap[3] ?? -1, bottomAlpha: bitmap[bottom + 3] ?? -1 }
}

// Each render window closes when its page is taken; without a listener the app would quit with the first.
electron.app.on("window-all-closed", () => {})

void electron.app.whenReady().then(async () => {
  const input = process.env.DESIGN_RENDER_INPUT ?? ""
  const pages: RenderPage[] = JSON.parse(await readFile(input, "utf8"))
  const out = path.dirname(input)
  const first = pages[0]!
  const render = renderService()

  // The first render of the process: it also sets up the render session, as the first export after a cold start does.
  const coldStarted = Date.now()
  const png = await render.png(first, { scale: 2 })
  const coldMs = Date.now() - coldStarted
  const clear = await render.png(pages.at(-1)!, { scale: 1, transparent: true })
  const one = await render.pdf(first)
  const parts = await Promise.all(pages.map((page) => render.pdf(page).then((result) => result.data)))
  const all = await mergePdf(parts, "Fixture")

  // A page whose script never returns: the render gives up on time and the next one still runs.
  const started = Date.now()

  const hung = await render.png({ html: "<!doctype html><script>while (true) {}</script>", width: 100, height: 100, flow: false }, { timeoutMs: 500 })
    .then(() => "rendered", (error: Error) => error.message)

  const hungMs = Date.now() - started
  const after = await render.png(first, { scale: 1 })

  // The network a page reaches: a local server counts every request and upgrade that gets through.
  let hits = 0

  const server = createServer((_request, response) => {
    hits++
    response.end("reached")
  })

  server.on("upgrade", (_request, socket) => {
    hits++
    socket.destroy()
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  // SAFETY: a server listening on a TCP port reports its AddressInfo, never a pipe name or null.
  const { port } = server.address() as import("node:net").AddressInfo

  const probe = `<!doctype html><script>
(async () => {
  const get = (url) => fetch(url).then((r) => String(r.status), () => "failed")
  const socket = () => new Promise((done) => {
    try {
      const ws = new WebSocket("ws://127.0.0.1:${port}/")
      ws.onopen = () => done("open")
      ws.onerror = () => done("failed")
    } catch { done("failed") }
  })
  const results = [
    "http " + (await get("http://127.0.0.1:${port}/")),
    "https-local " + (await get("https://127.0.0.1:${port}/")),
    "https-other " + (await get("https://example.com/")),
    "page " + (await get("https://molly-design.invalid/someone-else")),
    "ws " + (await socket()),
  ]
  window.__MOLLY_RENDER__ = { ready: true, errors: results, height: 10 }
})()
</script>`

  const probed = await render.png({ html: probe, width: 100, height: 100, flow: false }, { timeoutMs: 10_000 })
  server.close()

  await writeFile(path.join(out, "board@2x.png"), png.data)
  await writeFile(path.join(out, "clear.png"), clear.data)
  await writeFile(path.join(out, "board.pdf"), one.data)
  await writeFile(path.join(out, "all.pdf"), all)

  const { PDFDocument } = await import("pdf-lib")

  const pdfPages = async (data: Uint8Array) => {
    const doc = await PDFDocument.load(data)

    return doc.getPages().map((page) => {
      const { width, height } = page.getSize()

      return [Math.round(width), Math.round(height)]
    })
  }

  // Blocked requests: a page that tried to reach the network or Molly reports nothing back; the test reads the errors.
  process.stdout.write(
    `${JSON.stringify({
      png: inspect(png.data),
      pngErrors: png.report.errors,
      cold: { ms: coldMs, budget: RENDER_BUDGET_MS },
      clear: inspect(clear.data),
      pdf: { bytes: one.data.byteLength, pages: await pdfPages(one.data), head: Buffer.from(one.data.slice(0, 5)).toString() },
      all: { pages: await pdfPages(all) },
      hung: { message: hung, ms: hungMs, windows: electron.BrowserWindow.getAllWindows().length },
      after: inspect(after.data),
      network: { results: probed.report.errors, hits },
    })}\n`,
  )
  electron.app.quit()
})
