import { describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { crc32, zip } from "./zip"

const text = (value: string) => new TextEncoder().encode(value)

/** The entries of an archive, read back from its central directory. */
function read(archive: Uint8Array) {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  const end = archive.byteLength - 22
  expect(view.getUint32(end, true)).toBe(0x06054b50)
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  const entries: { name: string; data: string; crc: number; flags: number }[] = []

  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50)
    const nameLength = view.getUint16(at + 28, true)
    const size = view.getUint32(at + 24, true)
    const local = view.getUint32(at + 42, true)
    const name = new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength))
    const start = local + 30 + view.getUint16(local + 26, true)
    entries.push({
      name,
      data: new TextDecoder().decode(archive.subarray(start, start + size)),
      crc: view.getUint32(at + 16, true),
      flags: view.getUint16(at + 8, true),
    })
    at += 46 + nameLength
  }

  return entries
}

describe("zip", () => {
  test("crc32 matches the standard check value", () => {
    expect(crc32(text("123456789"))).toBe(0xcbf43926)
    expect(crc32(new Uint8Array())).toBe(0)
  })

  test("stores every entry with its name, bytes and checksum, UTF-8 names flagged", () => {
    const archive = zip([
      { name: "Меню/Main.png", data: text("png bytes") },
      { name: "Меню/Меню.html", data: text("<!doctype html>") },
      { name: "empty.txt", data: new Uint8Array() },
    ])

    const entries = read(archive)
    expect(entries.map((entry) => [entry.name, entry.data])).toEqual([
      ["Меню/Main.png", "png bytes"],
      ["Меню/Меню.html", "<!doctype html>"],
      ["empty.txt", ""],
    ])
    expect(entries[0]!.crc).toBe(crc32(text("png bytes")))
    expect(entries.every((entry) => entry.flags === 0x0800)).toBe(true)
  })

  test("refuses names that would land outside the folder it is unpacked in, and repeats", () => {
    for (const name of ["", "/abs.png", "a/../b.png", "a//b.png", "../up.png"])
      expect(() => zip([{ name, data: text("x") }])).toThrow("bad entry name")
    expect(() => zip([{ name: "a.png", data: text("x") }, { name: "a.png", data: text("y") }])).toThrow("twice")
  })

  test("the system's unzip accepts the archive, when it is installed", () => {
    const unzip = Bun.which("unzip")

    if (!unzip) return
    const dir = mkdtempSync(join(tmpdir(), "molly-zip-"))
    const file = join(dir, "export.zip")
    writeFileSync(file, zip([{ name: "Design/Main.png", data: text("png") }, { name: "Design/Design.pdf", data: text("%PDF") }]))
    const result = Bun.spawnSync([unzip, "-t", file])
    expect(result.exitCode).toBe(0)
    expect(result.stdout.toString()).toContain("No errors detected")
  })
})
