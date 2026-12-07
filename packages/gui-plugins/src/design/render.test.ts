import { expect, test } from "bun:test"
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { exportBoards } from "@molly/plugin-design/export"
// oxlint-disable-next-line no-restricted-imports -- a test helper that runs an Electron fixture, not the browser plugin itself
import { runElectronFixture } from "../browser/electron-run"

const CANVAS = path.join(import.meta.dir, "../../../plugin-design/canvas")

// Renders the demo canvas (two 640x400 artboards, a local PNG asset, text) with the desktop's renderer in the pinned
// Electron, from the same render documents the server builds for an export.
test(
  "a small artboard renders to a PNG of its size times the scale and to PDF pages of its size",
  async () => {
    const support = await readFile(path.join(CANVAS, "src/support.js"), "utf8")
    const plan = exportBoards({ canvasDir: path.join(CANVAS, "fixtures/spring-menu"), support })
    const dir = await mkdtemp(path.join(tmpdir(), "design-render-"))

    try {
      const input = path.join(dir, "pages.json")
      await writeFile(input, JSON.stringify(plan.boards.map(({ html, width, height, paper, flow }) => ({ html, width, height, paper, flow }))))

      const result = JSON.parse(
        await runElectronFixture({ fixture: path.join(import.meta.dir, "render.fixture.ts"), env: { DESIGN_RENDER_INPUT: input } }),
      )

      // 640x400 at 2x, and drawn: more than one color among the sampled pixels.
      expect(result.png).toMatchObject({ width: 1280, height: 800 })
      expect(result.png.colors).toBeGreaterThan(2)
      expect(result.pngErrors).toEqual([])

      // The cold render (session setup, window, fonts, capture) stays far inside the deadline, so a machine ten times
      // slower than this one still exports on the first try.
      expect(result.cold.budget).toBe(50_000)
      expect(result.cold.ms).toBeLessThan(result.cold.budget / 10)

      // Opaque by default; a transparent export keeps the artboard's own backdrop and leaves the rest clear.
      expect(result.png.bottomAlpha).toBe(255)
      expect(result.clear).toMatchObject({ width: 640, height: 400, topAlpha: 255, bottomAlpha: 0 })

      // One page of the artboard's size in points (640px = 480pt), a real PDF.
      expect(result.pdf.head).toBe("%PDF-")
      expect(result.pdf.pages).toEqual([[480, 300]])

      // A page stuck in a loop fails after its deadline, its window is gone, and the next render still works.
      expect(result.hung.message).toBe("The artboard did not finish rendering in time.")
      expect(result.hung.ms).toBeLessThan(45_000)
      expect(result.hung.windows).toBe(0)
      expect(result.after).toMatchObject({ width: 640, height: 400 })

      // The page reaches no network: plain http and websockets are cancelled, https outside the two font hosts is
      // answered 403 without leaving the app, another render's document is not there, and the local server saw nothing.
      expect(result.network.results).toEqual(["http failed", "https-local 403", "https-other 403", "page 404", "ws failed"])
      expect(result.network.hits).toBe(0)

      // Both artboards, one page each, in canvas order.
      expect(result.all.pages).toEqual([
        [480, 300],
        [480, 300],
      ])
    } finally {
      // DESIGN_RENDER_KEEP=<dir>: keep the files to look at them.
      if (process.env.DESIGN_RENDER_KEEP) await cp(dir, process.env.DESIGN_RENDER_KEEP, { recursive: true })
      await rm(dir, { recursive: true, force: true })
    }
  },
  90_000,
)
