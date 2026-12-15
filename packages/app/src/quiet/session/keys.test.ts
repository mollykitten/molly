import { describe, expect, test } from "bun:test"
import { createBlockKeys, createTurnKeys } from "./keys"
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

const group = (...tools: string[]): QuietBlock => ({
  type: "actions",
  id: tools[0],
  summary: "",
  open: false,
  steps: tools.map((id) => ({ id, kind: "run", verb: "Running", target: id, status: "done" })),
  onToggle: () => {},
})

// SAFETY: keys read only a block's type and id, never the card's model.
const proposal = { type: "proposal", model: {} } as QuietBlock

describe("block keys", () => {
  test("a block with no id keeps its key while text comes in before it", () => {
    const keys = createBlockKeys()

    expect(keys([text("a"), waiting])[1]).toBe(keys([text("a"), text("b"), waiting])[2])
  })

  test("a block with no id keeps its key when a block of another kind after it goes", () => {
    const keys = createBlockKeys()

    expect(keys([waiting, proposal])[0]).toBe(keys([waiting])[0])
  })

  test("a group of steps an older page extends at its start keeps its key", () => {
    const keys = createBlockKeys()

    const [before] = keys([group("t3", "t4")])

    expect(keys([group("t1", "t2", "t3", "t4")])).toEqual([before])
  })

  test("a reply of tool calls alone keeps its key when an older page extends them", () => {
    const keys = createTurnKeys()

    expect(keys([reply("m3", group("t3"))])).toEqual(["m3"])
    expect(keys([reply("m1", group("t1", "t2", "t3"))])).toEqual(["m3"])
  })

  test("two blocks with the same id keep a key each, the same ones every time", () => {
    const keys = createBlockKeys()
    const first = keys([text("a"), text("a")])

    expect(new Set(first).size).toBe(2)
    expect(keys([text("a"), text("a")])).toEqual(first)
    expect(keys([text("a"), text("a")])).toEqual(first)
  })
})
