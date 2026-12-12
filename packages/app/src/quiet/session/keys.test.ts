import { describe, expect, test } from "bun:test"
import { blockKeys, createTurnKeys } from "./keys"
import type { QuietBlock, QuietTurn } from "./model"

const text = (id: string): QuietBlock => ({ type: "markdown", id, text: id, streaming: false })

const waiting: QuietBlock = { type: "waiting", label: "Waiting" }

const thinking: QuietBlock = { type: "thinking", thinking: { label: "Thinking", open: false, onToggle: () => {} } }

const user = (id: string): QuietTurn => ({ type: "user", id, text: id })

const reply = (id: string, ...blocks: QuietBlock[]): QuietTurn => ({ type: "assistant", id, blocks })

describe("turn keys", () => {
  test("a turn an older page extends at its start keeps its key", () => {
    const keys = createTurnKeys()

    expect(keys([reply("m3", text("m3:0")), user("m4")])).toEqual(["m3", "m4"])
    expect(keys([user("m0"), reply("m1", text("m1:0"), text("m3:0")), user("m4")])).toEqual(["m0", "m3", "m4"])
  })

  test("the reply being thought about keeps its key once its first message arrives", () => {
    const keys = createTurnKeys()

    const [, live] = keys([user("m1"), reply("live:m1", thinking)])

    expect(keys([user("m1"), reply("m2", text("m2:0"))])[1]).toBe(live)
  })

  test("two turns never share a key when a note splits one", () => {
    const keys = createTurnKeys()

    keys([reply("m1", text("m1:0"), text("m3:0"))])

    expect(new Set(keys([reply("m1", text("m1:0")), reply("n2"), reply("m3", text("m3:0"))])).size).toBe(3)
  })
})

describe("block keys", () => {
  test("a block with no id keeps its key while text comes in before it", () => {
    expect(blockKeys([text("a"), waiting]).at(-1)).toBe(blockKeys([text("a"), text("b"), waiting]).at(-1))
  })
})
