import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DesignExport } from "./export.js"
import type { RenderJob } from "./rpc.js"

const board = { key: "Main.dc.html", title: "Menu", width: 640, height: 400, flow: false, html: "<p>x</p>" }
const job: RenderJob = { format: "png", scale: 1, transparent: false, board }

describe("render queue", () => {
  test("the first window takes the job, a second gets null, and the answer settles the call", async () => {
    const queue = DesignExport.queue()
    let id = ""
    const outcome = queue.request(job, (requestID) => void (id = requestID))
    expect(queue.take(id)).toEqual(job)
    expect(queue.take(id)).toBeNull()
    expect(queue.answer(id, { data: "AA==" })).toBe(true)
    expect(await outcome).toEqual({ type: "answer", answer: { data: "AA==" } })
    expect(queue.size).toBe(0)
    expect(queue.answer(id, { data: "AA==" })).toBe(false)
  })

  test("an answer for a job nobody took is refused", async () => {
    const queue = DesignExport.queue({ claimMs: 20 })
    let id = ""
    const outcome = queue.request(job, (requestID) => void (id = requestID))
    expect(queue.answer(id, { data: "AA==" })).toBe(false)
    expect(await outcome).toEqual({ type: "unclaimed" })
  })

  test("a taken job that is never answered times out; a job nobody announces is unclaimed", async () => {
    const slow = DesignExport.queue({ claimMs: 10, answerMs: 40 })
    let id = ""
    const outcome = slow.request(job, (requestID) => void (id = requestID))
    slow.take(id)
    expect(await outcome).toEqual({ type: "timeout" })

    const broken = DesignExport.queue()
    expect(await broken.request(job, () => Promise.reject(new Error("no events")))).toEqual({ type: "unclaimed" })
  })

  test("a cancelled call ends its job", async () => {
    const queue = DesignExport.queue()
    const controller = new AbortController()
    let id = ""
    const outcome = queue.request(job, (requestID) => void (id = requestID), controller.signal)
    controller.abort()
    expect(await outcome).toEqual({ type: "answer", answer: { error: "The tool call was cancelled." } })
    expect(queue.take(id)).toBeNull()
  })
})

describe("options", () => {
  test("scale stays within 0.25 and 4, and is 1 when it is not a number", () => {
    expect([
      DesignExport.scaleOf(2),
      DesignExport.scaleOf("3"),
      DesignExport.scaleOf(9),
      DesignExport.scaleOf(0.1),
    ]).toEqual([2, 3, 4, 0.25])
    expect([
      DesignExport.scaleOf(undefined),
      DesignExport.scaleOf("x"),
      DesignExport.scaleOf(-1),
      DesignExport.scaleOf(0),
    ]).toEqual([1, 1, 1, 1])
  })

  test("an artboard is found by its file, its file without the extension, or its title; nothing named is the first", () => {
    const boards = [board, { ...board, key: "Option-B.dc.html", title: "Night" }]
    expect(DesignExport.pickBoard(boards, undefined)).toBe(boards[0])
    expect(DesignExport.pickBoard(boards, "  ")).toBe(boards[0])
    expect(DesignExport.pickBoard(boards, "Option-B.dc.html")).toBe(boards[1])
    expect(DesignExport.pickBoard(boards, "option-b")).toBe(boards[1])
    expect(DesignExport.pickBoard(boards, "NIGHT")).toBe(boards[1])
    expect(DesignExport.pickBoard(boards, "Day")).toBeUndefined()
  })

  test("the file goes under .state/exports by default; a path is taken against the project and gets the format's extension", () => {
    const base = { root: "/p/.molly/design", directory: "/p", key: "Main.dc.html" }
    expect(DesignExport.outputPath({ ...base, path: undefined, format: "png" })).toBe(
      "/p/.molly/design/.state/exports/Main.png",
    )
    expect(DesignExport.outputPath({ ...base, path: "out/a", format: "pdf" })).toBe("/p/out/a.pdf")
    expect(DesignExport.outputPath({ ...base, path: "out/a.PDF", format: "pdf" })).toBe("/p/out/a.PDF")
    expect(DesignExport.outputPath({ ...base, path: "/tmp/b.png", format: "pdf" })).toBe("/tmp/b.png.pdf")
  })

  test("a canvas that does not build is refused with its errors, before anything renders", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "molly-export-empty-")))
    const answer = DesignExport.prepare({ args: {}, root, directory: root, support: "" })
    expect(answer).toBeString()
    expect(String(answer)).toStartWith("ERROR the canvas cannot be exported:")
  })
})

describe("the answer", () => {
  const directory = () => realpathSync(mkdtempSync(join(tmpdir(), "molly-export-out-")))

  test("no window, or a window that never finished, is an ERROR that says what to do", async () => {
    const dir = directory()
    const prepared = { job, file: join(dir, "a.png") }
    expect(String(await DesignExport.complete(prepared, { type: "unclaimed" }, dir))).toStartWith(
      "ERROR no Molly desktop window took the render",
    )
    expect(String(await DesignExport.complete(prepared, { type: "timeout" }, dir))).toStartWith(
      "ERROR the desktop took the render but did not finish",
    )
  })

  test("a picture too large to show is saved and described, not attached; a lowered scale and render errors are said", async () => {
    const dir = directory()
    const large = { ...job, scale: 4, board: { ...board, width: 3000, height: 1000 } }
    const data = Buffer.from("png").toString("base64")
    const answer = await DesignExport.complete(
      { job: large, file: join(dir, "big.png") },
      { type: "answer", answer: { data, scale: 3, errors: ["boom"] } },
      dir,
    )
    expect(typeof answer).toBe("string")
    expect(String(answer)).toContain("9000×3000 px at 3×")
    expect(String(answer)).toContain("the scale was lowered to 3×")
    expect(String(answer)).toContain("errors while it rendered: boom")
    expect(String(answer)).toContain("too large to show here")
    expect(readFileSync(join(dir, "big.png"), "utf8")).toBe("png")
  })
})
