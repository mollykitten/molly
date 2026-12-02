// Side-by-side and diff-overlay images from two PNGs, drawn on a canvas in a headless page (no image dependency).
//
// diff overlay: the app screenshot, with every pixel that differs from the mockup by more than `threshold` painted
// red, and the key boxes of both sides outlined (mockup: cyan, app: yellow).
import { readFileSync } from "node:fs"

const asUrl = (file) => `data:image/png;base64,${readFileSync(file).toString("base64")}`

export async function renderComparison(page, { mock, app, mockBoxes, appBoxes, sideBySide, diff, threshold = 40 }) {
  const result = await page.evaluate(
    async ({ mock, app, mockBoxes, appBoxes, threshold }) => {
      const load = (src) =>
        new Promise((resolve, reject) => {
          const image = new Image()
          image.onload = () => resolve(image)
          image.onerror = reject
          image.src = src
        })
      const [a, b] = await Promise.all([load(mock), load(app)])
      const w = Math.max(a.width, b.width)
      const h = Math.max(a.height, b.height)

      const draw = (image) => {
        const canvas = document.createElement("canvas")
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext("2d", { willReadFrequently: true })
        ctx.fillStyle = "#ff00ff"
        ctx.fillRect(0, 0, w, h)
        ctx.drawImage(image, 0, 0)
        return { canvas, ctx }
      }

      const ca = draw(a)
      const cb = draw(b)
      const da = ca.ctx.getImageData(0, 0, w, h)
      const db = cb.ctx.getImageData(0, 0, w, h)

      // Diff: the app, dimmed, with differing pixels in red.
      const out = document.createElement("canvas")
      out.width = w
      out.height = h
      const octx = out.getContext("2d")
      const od = octx.createImageData(w, h)
      let differing = 0
      for (let i = 0; i < da.data.length; i += 4) {
        const delta =
          Math.abs(da.data[i] - db.data[i]) + Math.abs(da.data[i + 1] - db.data[i + 1]) + Math.abs(da.data[i + 2] - db.data[i + 2])
        if (delta > threshold) {
          differing++
          od.data[i] = 255
          od.data[i + 1] = 40
          od.data[i + 2] = 60
          od.data[i + 3] = 255
        } else {
          od.data[i] = db.data[i] * 0.5 + 64
          od.data[i + 1] = db.data[i + 1] * 0.5 + 64
          od.data[i + 2] = db.data[i + 2] * 0.5 + 64
          od.data[i + 3] = 255
        }
      }
      octx.putImageData(od, 0, 0)
      octx.lineWidth = 1
      const outline = (boxes, color) => {
        octx.strokeStyle = color
        for (const box of Object.values(boxes ?? {})) octx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1)
      }
      outline(mockBoxes, "#00e5ff")
      outline(appBoxes, "#ffe600")

      // Side by side: mockup left, app right, with a gap.
      const gap = 24
      const side = document.createElement("canvas")
      side.width = w * 2 + gap
      side.height = h
      const sctx = side.getContext("2d")
      sctx.fillStyle = "#777"
      sctx.fillRect(0, 0, side.width, side.height)
      sctx.drawImage(a, 0, 0)
      sctx.drawImage(b, w + gap, 0)

      return {
        differing,
        ratio: differing / (w * h),
        diff: out.toDataURL("image/png"),
        side: side.toDataURL("image/png"),
      }
    },
    { mock: asUrl(mock), app: asUrl(app), mockBoxes, appBoxes, threshold },
  )

  const { writeFileSync } = await import("node:fs")
  writeFileSync(diff, Buffer.from(result.diff.split(",")[1], "base64"))
  writeFileSync(sideBySide, Buffer.from(result.side.split(",")[1], "base64"))
  return { differing: result.differing, ratio: result.ratio }
}
