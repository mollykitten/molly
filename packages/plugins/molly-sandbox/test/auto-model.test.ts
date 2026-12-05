import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { DEFAULT_FAST, readSlots, reviewerModel } from "../src/auto-model.js"

const home = () => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-auto-model-")))
  mkdirSync(path.join(dir, ".molly", "team"), { recursive: true })
  return { dir, env: { MOLLY_HOME: path.join(dir, ".molly") }, slots: (text: string) => writeFileSync(path.join(dir, ".molly", "team", "slots.json"), text) }
}

describe("readSlots", () => {
  test("reads the Auto reviewer and Fast slots from the user's file and nothing else", () => {
    const h = home()
    h.slots(JSON.stringify({ autoReviewer: "a/auto", fast: "b/fast", standard: "c/std" }))
    expect(readSlots(h.env, h.dir)).toEqual({ autoReviewer: "a/auto", fast: "b/fast" })
  })

  test("ignores a value that is not provider/model, a damaged file and a missing one", () => {
    const h = home()
    h.slots(JSON.stringify({ autoReviewer: "haiku", fast: "b c/d" }))
    expect(readSlots(h.env, h.dir)).toEqual({})
    h.slots("{not json")
    expect(readSlots(h.env, h.dir)).toEqual({})
    expect(readSlots({ MOLLY_HOME: path.join(h.dir, "nowhere") }, h.dir)).toEqual({})
  })
})

describe("reviewerModel", () => {
  const all = new Set(["a/auto", "b/fast", "c/config", DEFAULT_FAST, "s/session"])

  test("the sandbox file's model wins, then the Auto reviewer slot, then Fast, then the built-in fast model", () => {
    expect(reviewerModel({ configured: "c/config", slots: { autoReviewer: "a/auto", fast: "b/fast" }, available: all })).toBe("c/config")
    expect(reviewerModel({ slots: { autoReviewer: "a/auto", fast: "b/fast" }, available: all })).toBe("a/auto")
    expect(reviewerModel({ slots: { fast: "b/fast" }, available: all })).toBe("b/fast")
    expect(reviewerModel({ slots: {}, available: all })).toBe(DEFAULT_FAST)
  })

  test("a model that is not connected is never chosen; the session's own model is the last resort", () => {
    expect(reviewerModel({ configured: "gone/x", slots: { autoReviewer: "gone/y", fast: "b/fast" }, available: all })).toBe("b/fast")
    expect(reviewerModel({ slots: { autoReviewer: "gone/y" }, available: new Set(["s/session"]), session: "s/session" })).toBe("s/session")
    expect(reviewerModel({ slots: {}, available: new Set() })).toBeUndefined()
  })
})
