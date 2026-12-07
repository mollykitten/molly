import electron from "electron"
import { Option, Schema } from "effect"

// Renders Molly Design artboards to PNG and PDF in the main process. Each page is a self-contained document the server
// built (the artboard with its runtime and its local assets inlined, `canvas/src/export.js`), loaded into a hidden window
// of its own. The artboard is untrusted: the window has no preload, no Node, a sandbox and context isolation, and lives
// in a private in-memory session that reaches nothing but the document itself and the two Google Fonts hosts the canvas
// allows. Permissions, downloads, popups and navigation are refused.

/** One artboard to render. */
export interface RenderPage {
  /** The page's document. */
  readonly html: string
  /** The artboard's size in CSS pixels. */
  readonly width: number
  readonly height: number
  /** A printed artboard: its paper, and whether its text runs over several pages. */
  readonly paper?: "a4" | "letter"
  readonly flow?: boolean
}

export interface RenderOptions {
  /** Device pixels per CSS pixel of a PNG. */
  readonly scale?: number
  /** A PNG with no backdrop where the artboard paints none. */
  readonly transparent?: boolean
  /** How long a page may take to load and settle. */
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

/** What a page reported while it rendered. */
export interface RenderReport {
  /** Runtime errors the artboard showed, as their messages. */
  readonly errors: readonly string[]
  /** The height the content took, in CSS pixels. */
  readonly contentHeight: number
}

/** The document's host: never resolved by DNS (`.invalid`), answered from memory by the session's handler. */
const HOST = "molly-design.invalid"

const FONT_HOSTS = new Set(["fonts.googleapis.com", "fonts.gstatic.com"])

const PARTITION = "molly-design-render"

const MAX_SIDE = 8000
/** Chromium will not composite a surface larger than this on a side, in device pixels. */

const MAX_DEVICE_SIDE = 16_384

const pages = new Map<string, string>()

let prepared: Electron.Session | undefined

/** The private session, set up once: in memory, no cache, its own network rules. */
function renderSession() {
  if (prepared) return prepared
  const session = electron.session.fromPartition(PARTITION, { cache: false })

  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.setPermissionCheckHandler(() => false)
  session.setDevicePermissionHandler(() => false)
  session.setDisplayMediaRequestHandler((_request, callback) => callback({}))
  session.on("will-download", (event) => event.preventDefault())
  // Anything not https (http, ws, ftp, file) stops here; https is answered by the handler below.
  session.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url
    const allowed = url.startsWith("https://") || url.startsWith("data:") || url.startsWith("blob:") || url === "about:blank"

    callback({ cancel: !allowed })
  })
  session.protocol.handle("https", async (request) => {
    const url = new URL(request.url)

    if (url.hostname === HOST) {
      const html = pages.get(url.pathname.slice(1))

      if (html === undefined || request.method !== "GET") return new Response("not found", { status: 404 })

      return new Response(html, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" },
      })
    }

    // The fonts a canvas may use: the same two hosts its frames allow. No cookies go out (an in-memory session has none).
    if (FONT_HOSTS.has(url.hostname) && request.method === "GET")
      return session.fetch(request.url, { bypassCustomProtocolHandlers: true, credentials: "omit" })

    return new Response("blocked", { status: 403 })
  })
  prepared = session

  return session
}

const clamp = (value: number) => Math.max(1, Math.min(MAX_SIDE, Math.round(value)))

/** Opens a page in a hidden window and waits until the artboard mounted, its fonts loaded and its motion stopped. */
async function open(page: RenderPage, options: RenderOptions & { scale: number; media: "screen" | "print" }) {
  const width = clamp(page.width)
  const height = clamp(page.height)
  const id = crypto.randomUUID()

  const win = new electron.BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    frame: false,
    transparent: options.transparent === true,
    backgroundColor: options.transparent ? "#00000000" : "#ffffff",
    webPreferences: {
      session: renderSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      backgroundThrottling: false,
      spellcheck: false,
      navigateOnDragDrop: false,
      autoplayPolicy: "user-gesture-required",
      disableDialogs: true,
    },
  })

  const contents = win.webContents

  const close = () => {
    pages.delete(id)

    if (!win.isDestroyed()) win.destroy()
  }

  try {
    contents.setWindowOpenHandler(() => ({ action: "deny" }))
    contents.on("will-navigate", (event) => event.preventDefault())
    contents.on("will-frame-navigate", (event) => {
      if (!event.isMainFrame) event.preventDefault()
    })
    contents.setAudioMuted(true)
    // A debugger attached to contents that never loaded a page takes the main process down: give it an empty page first.
    await contents.loadURL("data:text/html,<!doctype html><title>render</title>")
    const cdp = contents.debugger
    cdp.attach("1.3")
    // The viewport is the artboard and the device pixel ratio is the export's scale, whatever screen the app is on.
    await cdp.sendCommand("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: options.scale, mobile: false })
    await cdp.sendCommand("Emulation.setEmulatedMedia", {
      media: options.media,
      // An artboard that honors reduced motion holds still on its own; the rest is stopped by the document's script.
      features: [
        { name: "prefers-reduced-motion", value: "reduce" },
        { name: "prefers-color-scheme", value: "light" },
      ],
    })

    if (options.transparent)
      await cdp.sendCommand("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } })
    pages.set(id, page.html)
    await contents.loadURL(`https://${HOST}/${id}`)
    const report = await settled(contents, options.timeoutMs ?? 20_000, options.signal)

    return { win, contents, cdp, width, height, report, close }
  } catch (error) {
    close()
    throw error
  }
}

/** What the page's boot script reports on `window.__MOLLY_RENDER__`. The page is untrusted, so every field is checked. */
const PageReport = Schema.Struct({
  ready: Schema.optionalKey(Schema.Boolean),
  errors: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  height: Schema.optionalKey(Schema.Finite),
})

const decodeReport = Schema.decodeUnknownOption(PageReport)

/** Polls the document's own report (see `BOOT` in `canvas/src/export.js`) until it says ready. */
async function settled(contents: Electron.WebContents, timeoutMs: number, signal?: AbortSignal): Promise<RenderReport> {
  const deadline = Date.now() + timeoutMs

  while (true) {
    if (signal?.aborted) throw signal.reason ?? new Error("The export was cancelled.")

    if (contents.isDestroyed()) throw new Error("The render window closed.")

    // A JSON round trip inside the page, so only plain data crosses: no getters or proxies the artboard could plant.
    const state = await contents
      .executeJavaScript("(() => { const r = window.__MOLLY_RENDER__; return r ? JSON.parse(JSON.stringify(r)) : null })()", false)
      .catch(() => null)

    const report = Option.getOrUndefined(decodeReport(state))

    if (report?.ready)
      return { errors: (report.errors ?? []).slice(0, 20).map(String), contentHeight: report.height ?? 0 }

    if (Date.now() > deadline) throw new Error("The artboard did not finish loading in time.")
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** A PNG of one artboard, `scale` device pixels per CSS pixel. */
export async function renderPng(page: RenderPage, options: RenderOptions = {}) {
  const scale = pngScale(page, options.scale)
  const opened = await open(page, { ...options, scale, media: "screen" })

  try {
    // SAFETY: `Page.captureScreenshot` answers `{ data }`, the image in base64, in every CDP version Electron ships.
    const shot = (await opened.cdp.sendCommand("Page.captureScreenshot", {
      format: "png",
      clip: { x: 0, y: 0, width: opened.width, height: opened.height, scale: 1 },
      captureBeyondViewport: false,
      fromSurface: true,
    })) as { data: string }

    return { data: new Uint8Array(Buffer.from(shot.data, "base64")), report: opened.report, scale }
  } finally {
    opened.close()
  }
}

/** The scale asked for, lowered so the picture stays within what Chromium composites. */
export function pngScale(page: Pick<RenderPage, "width" | "height">, scale = 1) {
  const wanted = Number.isFinite(scale) && scale > 0 ? Math.min(scale, 4) : 1
  const side = Math.max(clamp(page.width), clamp(page.height))

  return Math.min(wanted, MAX_DEVICE_SIDE / side)
}

/** Microns in a CSS pixel: 1in = 96px = 25 400µm. */
const MICRONS = 25_400 / 96

/** The size of a PDF page for an artboard, in inches, as `printToPDF` takes it. */
export function pdfPageSize(page: Pick<RenderPage, "width" | "height" | "paper">): "A4" | "Letter" | { width: number; height: number } {
  if (page.paper === "a4") return "A4"

  if (page.paper === "letter") return "Letter"
  // Whole microns: Chromium rounds the page to them, and a fraction more would start a second, empty page.
  const inches = (px: number) => Math.floor(clamp(px) * MICRONS) / 25_400

  return { width: inches(page.width), height: inches(page.height) }
}

/** A PDF of one artboard: one page of its size, or pages of its paper when it is a printed one. */
export async function renderPdf(page: RenderPage, options: RenderOptions = {}) {
  // A printed artboard is laid out for print, so its own `@media print` applies; a screen keeps the screen's look.
  const opened = await open(page, { ...options, scale: 1, media: page.paper ? "print" : "screen" })

  try {
    const data = await opened.contents.printToPDF({
      printBackground: true,
      pageSize: pdfPageSize(page),
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
      preferCSSPageSize: false,
      // A screen artboard fits its page; a printed one with no `flow` is one page of its paper.
      pageRanges: page.paper && !page.flow ? "1" : undefined,
      generateTaggedPDF: true,
    })

    return { data: new Uint8Array(data), report: opened.report }
  } finally {
    opened.close()
  }
}

/** One PDF with the pages of every artboard, in order. */
export async function mergePdf(parts: readonly Uint8Array[], title?: string) {
  const { PDFDocument } = await import("pdf-lib")
  const merged = await PDFDocument.create()

  for (const part of parts) {
    const source = await PDFDocument.load(part)
    const copied = await merged.copyPages(source, source.getPageIndices())

    for (const page of copied) merged.addPage(page)
  }

  if (title) merged.setTitle(title)
  merged.setProducer("Molly Design")
  merged.setCreator("Molly Design")

  return merged.save()
}
