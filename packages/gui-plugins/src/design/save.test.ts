import { afterAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { free, freeFolderName, numbered, placeFor, write } from "./save"

const bytes = (text: string) => new TextEncoder().encode(text)

const root = await mkdtemp(path.join(tmpdir(), "design-save-"))

afterAll(() => rm(root, { recursive: true, force: true }))

/** A fresh folder for one test. */
const scratch = () => mkdtemp(path.join(root, "t-"))

describe("placeFor", () => {
  test("a name typed with its extension is the one the dialog asked to replace", () => {
    expect(placeFor("/x/Main.png", { folder: false, extension: "png" })).toEqual({ path: "/x/Main.png", folder: false, replace: true })
    expect(placeFor("/x/Main.PNG", { folder: false, extension: "png" })).toEqual({ path: "/x/Main.PNG", folder: false, replace: true })
  })

  test("a name the extension is added to was never asked about, so it is only created", () => {
    expect(placeFor("/x/Main", { folder: false, extension: "pdf" })).toEqual({ path: "/x/Main.pdf", folder: false, replace: false })
  })

  test("a folder of PNGs replaces nothing", () => {
    expect(placeFor("/x/Spring Menu", { folder: true })).toEqual({ path: "/x/Spring Menu", folder: true, replace: false })
  })
})

describe("free", () => {
  test("a new name is free", async () => {
    const dir = await scratch()

    expect(await free({ path: path.join(dir, "Main.png"), folder: false, replace: false })).toBe(true)
    expect(await free({ path: path.join(dir, "Spring Menu"), folder: true, replace: false })).toBe(true)
  })

  test("an existing file is free only when the dialog asked to replace it", async () => {
    const dir = await scratch()

    const file = path.join(dir, "Main.pdf")
    await writeFile(file, "old")

    expect(await free({ path: file, folder: false, replace: true })).toBe(true)
    expect(await free({ path: file, folder: false, replace: false })).toBe(false)
  })

  test("a folder takes an existing folder but not a file of that name", async () => {
    const dir = await scratch()

    await mkdir(path.join(dir, "Spring Menu"))
    await writeFile(path.join(dir, "Night Menu"), "a file")

    expect(await free({ path: path.join(dir, "Spring Menu"), folder: true, replace: false })).toBe(true)
    expect(await free({ path: path.join(dir, "Night Menu"), folder: true, replace: false })).toBe(false)
  })

  test("a file never replaces a folder", async () => {
    const dir = await scratch()

    await mkdir(path.join(dir, "Main.png"))

    expect(await free({ path: path.join(dir, "Main.png"), folder: false, replace: true })).toBe(false)
  })
})

describe("write", () => {
  test("replaces a file the dialog asked about", async () => {
    const dir = await scratch()

    const file = path.join(dir, "Main.png")
    await writeFile(file, "old")

    expect(await write({ path: file, folder: false, replace: true }, { type: "file", data: bytes("new") })).toEqual({ path: file })
    expect(await readFile(file, "utf8")).toBe("new")
  })

  test("never replaces a file nobody asked about, and says the name is taken", async () => {
    const dir = await scratch()

    const file = path.join(dir, "Main.pdf")
    await writeFile(file, "old")

    expect(await write({ path: file, folder: false, replace: false }, { type: "file", data: bytes("new") })).toEqual({ taken: "Main.pdf" })
    expect(await readFile(file, "utf8")).toBe("old")
  })

  test("a second export into the same folder adds numbered files and keeps the first ones", async () => {
    const dir = await scratch()
    const place = { path: path.join(dir, "Spring Menu"), folder: true, replace: false }

    const files = [
      { name: "Main.png", data: bytes("one") },
      { name: "Option-B.png", data: bytes("two") },
    ]


    expect(await write(place, { type: "folder", files })).toEqual({ path: place.path })
    expect(await write(place, { type: "folder", files: files.map((file) => ({ ...file, data: bytes("again") })) })).toEqual({
      path: place.path,
    })

    expect((await readdir(place.path)).sort()).toEqual(["Main 2.png", "Main.png", "Option-B 2.png", "Option-B.png"])
    expect(await readFile(path.join(place.path, "Main.png"), "utf8")).toBe("one")
    expect(await readFile(path.join(place.path, "Main 2.png"), "utf8")).toBe("again")
  })

  test("a file where the folder should go is answered as taken, not a raw error", async () => {
    const dir = await scratch()

    const taken = path.join(dir, "Spring Menu")
    await writeFile(taken, "a file")

    expect(await write({ path: taken, folder: true, replace: false }, { type: "folder", files: [{ name: "Main.png", data: bytes("x") }] })).toEqual({
      taken: "Spring Menu",
    })
    expect(await readFile(taken, "utf8")).toBe("a file")
  })
})

test("numbered keeps the extension and counts from 2", () => {
  expect(numbered("Main.png", 1)).toBe("Main.png")
  expect(numbered("Main.png", 2)).toBe("Main 2.png")
  expect(numbered("Option-B.png", 13)).toBe("Option-B 13.png")
  expect(numbered("v1.2 Menu", 2, true)).toBe("v1.2 Menu 2")
})

test("a folder export proposes the first folder name not taken, so the dialog never opens inside an old export", async () => {
  const dir = await scratch()

  expect(await freeFolderName(dir, "Spring Menu")).toBe("Spring Menu")
  await mkdir(path.join(dir, "Spring Menu"))
  await writeFile(path.join(dir, "Spring Menu 2"), "a file")

  expect(await freeFolderName(dir, "Spring Menu")).toBe("Spring Menu 3")
})
