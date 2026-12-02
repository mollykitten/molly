import { describe, expect, test } from "bun:test"
import { parseState, type StageCommand } from "./bridge"
import { clock, controlOf, designModel } from "./map"

const t = (key: string, params?: Record<string, string | number>) => (params ? `${key}:${JSON.stringify(params)}` : key)

const noop = () => {}

describe("parseState", () => {
  const good = { source: "molly-design", type: "state", state: { boards: [{ key: "Main.dc.html", title: "Main" }], selected: "Main.dc.html", controls: [], interactive: true, playing: false, commenting: false } }

  test("takes the viewer's state message and nothing else", () => {
    expect(parseState(good)?.boards).toEqual([{ key: "Main.dc.html", title: "Main" }])
    expect(parseState({ ...good, source: "other" })).toBeUndefined()
    expect(parseState({ ...good, type: "command" })).toBeUndefined()
    expect(parseState("state")).toBeUndefined()
    expect(parseState(null)).toBeUndefined()
  })

  test("drops fields that are not plain values and bounds what it keeps", () => {
    const parsed = parseState({
      ...good,
      state: {
        ...good.state,
        boards: [{ key: 5, title: "x" }, { key: "a", title: "b".repeat(500) }],
        controls: [
          { name: "accent", editor: "color", value: "#fff", options: ["#fff", { evil: 1 }, 3] },
          { name: "bad", editor: "text", value: { nested: true } },
          { name: "n", editor: "range", value: 1, min: "0", max: 10 },
          { name: "m", editor: "range", value: 1, max: 10 },
        ],
      },
    })!

    expect(parsed.boards).toEqual([{ key: "a", title: "b".repeat(120) }])
    // A control with a field of the wrong type is dropped whole; the others stay.
    expect(parsed.controls.map((control) => control.name)).toEqual(["accent", "m"])
    expect(parsed.controls[0]!.options).toEqual(["#fff", 3])
    expect(parsed.controls[1]).toMatchObject({ name: "m", max: 10 })
    expect(parsed.controls[1]!.min).toBeUndefined()
  })
})

describe("controlOf", () => {
  const post: (command: StageCommand) => void = noop
  test("maps each editor to a control", () => {
    expect(controlOf({ name: "accent", editor: "color", value: "#fff", options: ["#fff", "#000"] }, "b", post).type).toBe("swatches")
    expect(controlOf({ name: "accent", editor: "color", value: "#fff" }, "b", post).type).toBe("text")
    expect(controlOf({ name: "r", editor: "range", value: 3, min: 0, max: 10 }, "b", post).type).toBe("range")
    expect(controlOf({ name: "mode", editor: "enum", value: "a", options: ["a", "b"] }, "b", post).type).toBe("choice")
    expect(controlOf({ name: "on", editor: "boolean", value: true }, "b", post).type).toBe("toggle")
    expect(controlOf({ name: "title", editor: "text", value: "x" }, "b", post).type).toBe("text")
  })

  test("a change is posted to the viewer with the board and the prop, an enum keeps its option's type", () => {
    const sent: unknown[] = []
    const control = controlOf({ name: "cols", editor: "select", value: 2, options: [1, 2, 3] }, "Main.dc.html", (command) => sent.push(command))

    if (control.type !== "choice") throw new Error("expected a choice")
    control.onChange("3")
    expect(sent).toEqual([{ type: "prop", key: "Main.dc.html", name: "cols", value: 3 }])
  })
})

describe("designModel", () => {
  const thread = (over: Partial<Parameters<typeof designModel>[0]["threads"][number]>) => ({
    id: "c_1", pin: 1, source: "local" as const, status: "open" as const, createdAt: "2026-12-03T12:04:00Z", text: "Smaller", ...over,
  })

  test("the user's open comment can be sent and deleted; an imported or resolved one cannot be sent", () => {
    const sent: string[] = []

    const model = designModel({
      t, stage: undefined, post: noop, send: (id) => sent.push(id), remove: noop,
      threads: [thread({}), thread({ id: "c_2", pin: 2, source: "imported" }), thread({ id: "c_3", pin: 3, status: "resolved", reply: "Done" })],
    })

    expect(model.comments.items.map((item) => [Boolean(item.onSend), Boolean(item.onDelete)])).toEqual([[true, true], [false, true], [false, false]])
    model.comments.items[0]!.onSend!()
    expect(sent).toEqual(["c_1"])
    expect(model.comments.summary).toBe('comments.open:{"count":2}')
    expect(model.comments.items[2]!.reply).toBe("comments.agent Done")
    expect(model.comments.items[1]!.meta.startsWith("comments.imported")).toBe(true)
  })

  test("Play is disabled until an interactive artboard is selected; Share waits for sharing", () => {
    const stage = { boards: [{ key: "a", title: "A" }], selected: "a", controls: [], interactive: false, playing: false, commenting: false }
    const base = { t, post: noop, send: noop, remove: noop, threads: [] }
    expect(designModel({ ...base, stage }).play.disabled).toBe(true)
    expect(designModel({ ...base, stage: { ...stage, interactive: true } }).play.disabled).toBeUndefined()
    expect(designModel({ ...base, stage }).share.disabled).toBe(true)
  })

  test("no stage yet: an empty board list and no tweaks", () => {
    const model = designModel({ t, stage: undefined, post: noop, send: noop, remove: noop, threads: [] })
    expect(model.boards.options).toEqual([])
    expect(model.boards.label).toBe("board.none")
    expect(model.tweaks.controls).toEqual([])
  })
})

test("clock", () => {
  expect(clock("not a date")).toBe("")
  expect(clock("2026-12-03T12:04:00Z")).toMatch(/^\d{2}:\d{2}$/)
})
