// Serves the Quiet mockup artboards (`mockups/*.dc.html`) for measurement.
//
// The artboards are Design Component pages: they load `./support.js`, the canvas runtime, which is not part of this
// repository (it belongs to the Design artifact type). Put it at `quiet-fidelity/.cache/support.js`; see README.md.
//
// The theme tweak (`props.theme`) is read from `window.__QT`, which the capture script sets before the page runs, so
// both themes render through the artboards' own code (accent readable(), field theme) rather than a patched attribute.
import { createServer } from "node:http"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, normalize } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const mockups = join(here, "mockups")
const runtime = join(here, ".cache", "support.js")

const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8" }

// `p.theme ?? 'dark'` and `this.props.theme ?? 'dark'` are the tweak defaults; `window.__QT` overrides them.
// Artboard 08 sets Geist and Geist Mono; the app has the Quiet type system only (Inter, JetBrains Mono). The box geometry
// is the same in both (measured: no card or column moves), so the artboard is rendered with the app's fonts.
const swapFonts = (html) =>
  html
    .replace(
      "family=Geist:wght@400;500;600&amp;family=Geist+Mono:wght@400;500",
      "family=Inter:wght@400;500;600&amp;family=JetBrains+Mono:wght@400;500",
    )
    .replaceAll("'Geist Mono'", "'JetBrains Mono'")
    .replaceAll("'Geist'", "'Inter'")

export function patch(html) {
  return swapFonts(html)
    .replaceAll("this.props.theme ?? 'dark'", "(window.__QT ?? this.props.theme ?? 'dark')")
    .replaceAll("p.theme ?? 'dark'", "(window.__QT ?? p.theme ?? 'dark')")
}

export function serveMockups(port = 0) {
  if (!existsSync(runtime)) throw new Error(`missing ${runtime}: see quiet-fidelity/README.md`)

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost")
    const name = normalize(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, "")
    const file = name === "support.js" ? runtime : join(mockups, name)

    if (!file.startsWith(name === "support.js" ? runtime : mockups) || !existsSync(file)) {
      res.writeHead(404).end("not found")
      return
    }

    const ext = file.slice(file.lastIndexOf("."))
    const body = readFileSync(file)
    res.writeHead(200, { "content-type": types[ext] ?? "application/octet-stream" })
    res.end(ext === ".html" ? patch(body.toString("utf8")) : body)
  })

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve({ server, port: server.address().port }))
  })
}
