import { describe, expect, test } from "bun:test"
import type { ExportPage } from "./contract"
import { build, fileName, target, type Renderer } from "./files"

const page = (key: string, title: string): ExportPage => ({ key, title, width: 640, height: 400, flow: false, html: "<p></p>" })

const boards = [page("Main.dc.html", "Menu"), page("Option-B.dc.html", "Night")]

const bytes = (value: string) => new TextEncoder().encode(value)

const text = (value: Uint8Array) => new TextDecoder().decode(value)

/** Renders a page as its key, and reports one error for the night board. */
const renderer: Renderer = {
  png: async (item) => ({ data: bytes(`png:${item.key}`), errors: item.title === "Night" ? ["x is not defined"] : [] }),
  pdf: async (item) => ({ data: bytes(`pdf:${item.key}`), errors: [] }),
  merge: async (parts, title) => bytes(`merged(${title}):${parts.map(text).join("+")}`),
}

describe("export files", () => {
  test("names are safe for every file system", () => {
    expect(fileName("Main.dc.html")).toBe("Main")
    expect(fileName('a/b\\c:d*e?"f<g>h|i')).toBe("a b c d e f g h i")
    expect(fileName("...")).toBe("Design")
    expect(fileName("NUL")).toBe("NUL_")
    expect(fileName("lpt9.dc.html")).toBe("lpt9_")
    expect(fileName("Menu..")).toBe("Menu")
    expect(fileName("Весеннее меню")).toBe("Весеннее меню")
  })

  test("the dialog proposes the artboard for one PNG or PDF, the canvas otherwise, and a folder for several PNGs", () => {
    expect(target("png", "Spring Menu", [boards[0]!])).toEqual({ name: "Main.png", extension: "png", folder: false })
    expect(target("png", "Spring Menu", boards)).toEqual({ name: "Spring Menu", folder: true })
    expect(target("pdf", "Spring Menu", [boards[1]!])).toEqual({ name: "Option-B.pdf", extension: "pdf", folder: false })
    expect(target("pdf", "Spring Menu", boards)).toEqual({ name: "Spring Menu.pdf", extension: "pdf", folder: false })
    expect(target("html", "Spring Menu", boards)).toEqual({ name: "Spring Menu.html", extension: "html", folder: false })
    expect(target("zip", "", boards)).toEqual({ name: "Design.zip", extension: "zip", folder: false })
  })

  test("one PNG is a file; several are a folder, with the errors the artboards showed", async () => {
    const one = await build({ kind: "png", title: "Spring Menu", boards: [boards[0]!] }, renderer)
    expect(one.output.type === "file" && text(one.output.data)).toBe("png:Main.dc.html")

    const all = await build({ kind: "png", title: "Spring Menu", boards }, renderer)
    expect(all.output.type === "folder" && all.output.files.map((file) => [file.name, text(file.data)])).toEqual([
      ["Main.png", "png:Main.dc.html"],
      ["Option-B.png", "png:Option-B.dc.html"],
    ])
    expect(all.errors).toEqual(["Night: x is not defined"])
  })

  test("two artboards whose safe names collide do not overwrite each other", async () => {
    const twins = await build({ kind: "png", title: "T", boards: [page("a:b.dc.html", "1"), page("a b.dc.html", "2")] }, renderer)
    expect(twins.output.type === "folder" && twins.output.files.map((file) => file.name)).toEqual(["a b.png", "a b 2.png"])
  })

  test("a PDF of several artboards is one document with a page each; one artboard is not merged", async () => {
    const all = await build({ kind: "pdf", title: "Spring Menu", boards }, renderer)
    expect(all.output.type === "file" && text(all.output.data)).toBe("merged(Spring Menu):pdf:Main.dc.html+pdf:Option-B.dc.html")
    const one = await build({ kind: "pdf", title: "Spring Menu", boards: [boards[0]!] }, renderer)
    expect(one.output.type === "file" && text(one.output.data)).toBe("pdf:Main.dc.html")
  })

  test("HTML is the viewer the server built; without it the export fails", async () => {
    const html = await build({ kind: "html", title: "S", boards: [], viewer: "<!doctype html>" }, renderer)
    expect(html.output.type === "file" && text(html.output.data)).toBe("<!doctype html>")
    await expect(build({ kind: "html", title: "S", boards }, renderer)).rejects.toThrow("viewer is missing")
    await expect(build({ kind: "png", title: "S", boards: [] }, renderer)).rejects.toThrow("no artboards")
  })

  test("a ZIP holds a PNG per artboard, the PDF and the viewer, in a folder named after the canvas", async () => {
    const packed = await build({ kind: "zip", title: "Spring Menu", boards, viewer: "<html>" }, renderer)

    if (packed.output.type !== "file") throw new Error("expected a file")
    const archive = text(packed.output.data)

    for (const name of ["Spring Menu/Main.png", "Spring Menu/Option-B.png", "Spring Menu/Spring Menu.pdf", "Spring Menu/Spring Menu.html"])
      expect(archive).toContain(name)
    expect(archive.startsWith("PK\u0003\u0004")).toBe(true)
  })
})
