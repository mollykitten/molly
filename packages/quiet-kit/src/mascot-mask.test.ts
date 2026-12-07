import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { Schema } from "effect"
import { MASCOT_METRICS, flicker, mascotBox, mascotGlyphs, mascotMask, mascotText } from "./mascot-mask"

// Reference: the `<pre>` of the mockup, measured in Chrome by quiet-fidelity/capture-mockups.mjs (`fixtures/mascot-home.dark.json`
// holds its width and height).
const decodeReference = Schema.decodeUnknownSync(
  Schema.Struct({ boxes: Schema.Struct({ mascot: Schema.Struct({ w: Schema.Number, h: Schema.Number }) }) }),
)

const reference = decodeReference(
  JSON.parse(readFileSync(new URL("./fixtures/mascot-home.dark.json", import.meta.url), "utf8")),
).boxes.mascot

function seeded(seed: number) {
  let a = seed

  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe("mascot mask", () => {
  test("is the 38 x 23 grid of the mockup", () => {
    const mask = mascotMask()

    expect(mask.length).toBe(MASCOT_METRICS.rows)
    expect(mask.every((row) => row.length === MASCOT_METRICS.cols)).toBe(true)
  })

  test("draws a cat: ears, head, body, tail and a nose", () => {
    const flat = mascotMask().flat()

    expect(flat.filter((v) => v === 1).length).toBeGreaterThan(300)
    expect(flat.filter((v) => v === 2).length).toBeGreaterThan(0)
  })

  test("trims trailing spaces of every row and never emits one", () => {
    const text = mascotText(mascotGlyphs(seeded(1)))

    expect(text.split("\n").every((line) => line === line.trimEnd())).toBe(true)
  })

  test("flicker changes some glyphs, not the silhouette", () => {
    const random = seeded(2)
    const glyphs = mascotGlyphs(random)
    const before = mascotText(glyphs)
    flicker(glyphs, random)
    const after = mascotText(glyphs)

    expect(after).not.toBe(before)
    expect(after.replace(/[a-zA-Z0-9]/g, "x")).toBe(before.replace(/[a-zA-Z0-9]/g, "x"))
  })
})

describe("mascot proportions", () => {
  test("the box implied by the cell metrics keeps the mockup's aspect ratio within 2%", () => {
    const box = mascotBox(mascotText(mascotGlyphs(seeded(3))))

    const ratio = box.width / box.height
    const expected = reference.w / reference.h

    expect(Math.abs(ratio - expected) / expected).toBeLessThan(0.02)
  })

  test("and its size within a pixel of the measured mockup box", () => {
    const box = mascotBox(mascotText(mascotGlyphs(seeded(4))))

    expect(Math.abs(box.width - reference.w)).toBeLessThan(1)
    expect(Math.abs(box.height - reference.h)).toBeLessThan(1)
  })
})
