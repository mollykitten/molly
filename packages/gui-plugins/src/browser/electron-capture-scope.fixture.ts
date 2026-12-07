import electron from "electron"

// The Electron main process of `electron-capture-scope.test.ts`, bundled and run by the pinned Electron. It does what the
// desktop does with a browser pane: a window whose shell page (the renderer) draws an empty box, and over that box a
// WebContentsView with the page (embeds.ts). It then takes the pictures an outside client can get, and prints, as one JSON
// line, the pixel each one has in the middle of the box, and the debugging targets that client sees (Playwright,
// `chrome://inspect`).

const ORANGE = "#ff5a1f"

const shellHtml = `<!doctype html><title>shell</title><body style="margin:0;background:#f4f1ec"><div id="bar" style="height:60px;background:#ddd"></div><div id="box" style="position:absolute;left:0;top:60px;right:0;bottom:0"></div>`

const pageHtml = `<!doctype html><title>panel page</title><body style="margin:0;background:${ORANGE}">`

const WIDTH = 600

const HEIGHT = 400

/** The color of one pixel of a picture, as [red, green, blue]; the bitmap is BGRA on the systems Electron runs on, and the order is not assumed. */
function middle(image: electron.NativeImage) {
  const { width, height } = image.getSize()
  const bitmap = image.toBitmap()
  const at = (Math.floor(height * 0.75) * width + Math.floor(width / 2)) * 4

  return [bitmap[at] ?? 0, bitmap[at + 1] ?? 0, bitmap[at + 2] ?? 0]
}

/** The pictures of a window are taken with the shell's debugger like an outside client does, over its WebSocket. */
async function screenshot(socketUrl: string) {
  const socket = new WebSocket(socketUrl)

  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve()
    socket.onerror = () => reject(new Error("debugging socket"))
  })

  const reply = new Promise<string>((resolve) => {
    socket.onmessage = (event) => resolve(String(event.data))
  })

  socket.send(JSON.stringify({ id: 1, method: "Page.captureScreenshot", params: { format: "png" } }))
  const data: { result: { data: string } } = JSON.parse(await reply)

  socket.close()

  return electron.nativeImage.createFromBuffer(Buffer.from(data.result.data, "base64"))
}

// A port in the dynamic range; the switch has to be set before the app is ready, so it cannot be asked for.
const port = 40_000 + Math.floor(Math.random() * 20_000)

electron.app.commandLine.appendSwitch("remote-debugging-port", String(port))

void electron.app.whenReady().then(async () => {
  const win = new electron.BrowserWindow({ show: false, width: WIDTH, height: HEIGHT, useContentSize: true })
  const view = new electron.WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true } })

  await win.loadURL(`data:text/html,${encodeURIComponent(shellHtml)}`)
  win.contentView.addChildView(view)
  view.setBounds({ x: 0, y: 60, width: WIDTH, height: HEIGHT - 60 })
  await view.webContents.loadURL(`data:text/html,${encodeURIComponent(pageHtml)}`)
  // A hidden window has no surface to capture. This one is on screen for the pictures, fully transparent and without focus.
  win.setOpacity(0)
  win.showInactive()
  // A frame with the view in place before anything is captured.
  await new Promise((resolve) => setTimeout(resolve, 500))

  const targets: { type: string; url: string; webSocketDebuggerUrl: string }[] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const shell = targets.find((target) => target.url.includes("shell"))
  const panel = targets.find((target) => target.url.includes("panel%20page"))

  const attempt = async (take: () => Promise<electron.NativeImage>) => {
    try {
      return middle(await take())
    } catch (error) {
      return String(error)
    }
  }

  const shellDebugger = shell ? await attempt(() => screenshot(shell.webSocketDebuggerUrl)) : undefined
  const shellApi = await attempt(() => win.webContents.capturePage())
  const panelDebugger = panel ? await attempt(() => screenshot(panel.webSocketDebuggerUrl)) : undefined

  process.stdout.write(
    `${JSON.stringify({
      targets: targets.map((target) => ({ type: target.type, shell: target.url.includes("shell"), panel: target.url.includes("panel%20page") })),
      shellDebugger,
      shellApi,
      panelDebugger,
    })}\n`,
  )
  electron.app.quit()
})
