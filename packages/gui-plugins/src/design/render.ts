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

const FONT_HOSTS: readonly string[] = ["fonts.googleapis.com", "fonts.gstatic.com"]

const PARTITION = "molly-design-render"

const MAX_SIDE = 8000
/** Chromium will not composite a surface larger than this on a side, in device pixels. */

const MAX_DEVICE_SIDE = 16_384

/** The documents being rendered, by id: what the private session answers for `https://molly-design.invalid/<id>`. */
type Pages = Map<string, string>

/**
 * Sets up the private session: in memory, no cache, its own network rules. The partition lives as long as the app, so
 * a second setup (the plugin reloaded) replaces the handlers of the first instead of adding to them.
 */
function renderSession(pages: Pages) {
  const session = electron.session.fromPartition(PARTITION, { cache: false })

  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.setPermissionCheckHandler(() => false)
  session.setDevicePermissionHandler(() => false)
  session.setDisplayMediaRequestHandler((_request, callback) => callback({}))
  session.removeAllListeners("will-download")
  session.on("will-download", (event) => event.preventDefault())
  // Anything not https (http, ws, ftp, file) stops here; https is answered by the handler below.
  session.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url
    const allowed = url.startsWith("https://") || url.startsWith("data:") || url.startsWith("blob:") || url === "about:blank"

    callback({ cancel: !allowed })
  })

  if (session.protocol.isProtocolHandled("https")) session.protocol.unhandle("https")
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
    if (FONT_HOSTS.includes(url.hostname) && request.method === "GET")
      return session.fetch(request.url, { bypassCustomProtocolHandlers: true, credentials: "omit" })

    return new Response("blocked", { status: 403 })
  })

  return session
}

const clamp = (value: number) => Math.max(1, Math.min(MAX_SIDE, Math.round(value)))

/** Opens a page in a hidden window and waits until the artboard mounted, its fonts loaded and its motion stopped. */
type Opening = RenderOptions & { scale: number; media: "screen" | "print"; own: Own; pages: Pages; session: Electron.Session }

async function open(page: RenderPage, options: Opening) {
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
      session: options.session,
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
    options.pages.delete(id)

    if (!win.isDestroyed()) win.destroy()
  }

  options.own(() => {
    // A page stuck in a loop never answers a close: its renderer is ended first.
    if (!win.isDestroyed()) contents.forcefullyCrashRenderer()
    close()
  })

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
    options.pages.set(id, page.html)
    await contents.loadURL(`https://${HOST}/${id}`)
    const report = await settled(contents, options.timeoutMs ?? LOAD_MS, options.signal)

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

/** What a render hands `bounded`: how to end its window when the render runs out of time or is cancelled. */
type Own = (kill: () => void) => void

/** Time a page gets to load and settle. */
const LOAD_MS = 20_000

/** Time a page gets to be captured or printed once it has settled. */
const CAPTURE_MS = 30_000

/**
 * The whole deadline of one render with the default load time. The first render of a process sets up the render
 * session too; `render.test.ts` holds that cold render to a small part of this budget.
 */
export const RENDER_BUDGET_MS = LOAD_MS + CAPTURE_MS

/**
 * Runs one render under one deadline and the caller's signal. `loadURL`, `executeJavaScript` and `printToPDF` wait on
 * the page, so a page that never settles (a loop in its script, a font that never answers) would hold the queue
 * forever: when time runs out its window is ended and the render fails.
 */
export async function bounded<T>(options: RenderOptions, run: (own: Own) => Promise<T>): Promise<T> {
  const kills: (() => void)[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined

  const stop = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The artboard did not finish rendering in time.")), (options.timeoutMs ?? LOAD_MS) + CAPTURE_MS)
    onAbort = () => reject(options.signal?.reason ?? new Error("The export was cancelled."))

    if (options.signal?.aborted) onAbort()
    else options.signal?.addEventListener("abort", onAbort, { once: true })
  })

  const work = run((kill) => kills.push(kill))

  // Whichever loses the race settles later with nobody listening.
  stop.catch(() => undefined)
  work.catch(() => undefined)

  try {
    return await Promise.race([work, stop])
  } catch (error) {
    for (const kill of kills) kill()
    throw error
  } finally {
    clearTimeout(timer)

    if (onAbort) options.signal?.removeEventListener("abort", onAbort)
  }
}

/** Where renders happen: the private session and the documents it is serving. */
type Place = { readonly pages: Pages; readonly session: Electron.Session }

/**
 * The renderer: its private session and the documents in flight. The main process makes one in the plugin's setup;
 * every PNG and PDF goes through it.
 */
export function renderService() {
  const pages: Pages = new Map()
  // The session is set up on the first render: a partition can only be made once the app is ready.
  let session: Electron.Session | undefined

  const place = (): Place => {
    session ??= renderSession(pages)

    return { pages, session }
  }

  return {
    /** A PNG of one artboard, `scale` device pixels per CSS pixel. */
    png: (page: RenderPage, options: RenderOptions = {}) => bounded(options, (own) => capturePng(place(), page, options, own)),
    /** A PDF of one artboard: one page of its size, or pages of its paper when it is a printed one. */
    pdf: (page: RenderPage, options: RenderOptions = {}) => bounded(options, (own) => printPdf(place(), page, options, own)),
  }
}

export type RenderService = ReturnType<typeof renderService>

async function capturePng(place: Place, page: RenderPage, options: RenderOptions, own: Own) {
  const scale = pngScale(page, options.scale)
  const opened = await open(page, { ...options, ...place, scale, media: "screen", own })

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

async function printPdf(place: Place, page: RenderPage, options: RenderOptions, own: Own) {
  // A printed artboard is laid out for print, so its own `@media print` applies; a screen keeps the screen's look.
  const opened = await open(page, { ...options, ...place, scale: 1, media: page.paper ? "print" : "screen", own })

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
