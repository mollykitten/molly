import { describe, expect, test } from "bun:test"
import { turnLive, turnText } from "./copy"
import type { QuietBlock, QuietTurn } from "./model"

const reply = (...blocks: QuietBlock[]): QuietTurn => ({ type: "assistant", id: "a1", blocks })

const md = (text: string, streaming = false): QuietBlock => ({ type: "markdown", id: `m:${text.length}`, text, streaming })

describe("turnText", () => {
  test("a person's message copies as typed", () => {
    expect(turnText({ type: "user", id: "u1", text: "Fix the **tunnel**\n\n- on Wi-Fi\n- on LTE" })).toBe(
      "Fix the **tunnel**\n\n- on Wi-Fi\n- on LTE",
    )
  })

  test("a reply copies its markdown and leaves out steps, thinking and cards", () => {
    const turn = reply(
      { type: "thinking", thinking: { label: "Thought for 3 s", reasoning: "secret plan", open: false, onToggle: () => {} } },
      md("I looked at the controller."),
      {
        type: "actions",
        id: "t1",
        summary: "Read 2 files",
        open: false,
        steps: [{ id: "s1", kind: "read", status: "done", verb: "Read", target: "vpn.dart" }],
      },
      { type: "shell", command: "flutter test", output: "46 passed" },
      { type: "row", label: "test", detail: ["46 passed"] },
      md("Fixed:\n\n```dart\nawait core.close();\n```\n\n| file | change |\n| --- | --- |\n| vpn.dart | waits |"),
      { type: "note", id: "n1", label: "worker", text: "finished a turn" },
    )

    expect(turnText(turn)).toBe(
      "I looked at the controller.\n\nFixed:\n\n```dart\nawait core.close();\n```\n\n| file | change |\n| --- | --- |\n| vpn.dart | waits |",
    )
  })

  test("inline code of a plain paragraph keeps its backticks", () => {
    expect(turnText(reply({ type: "text", segments: ["Run ", { code: "bun test" }, " again."] }))).toBe("Run `bun test` again.")
  })

  test("a reply of steps alone copies nothing", () => {
    expect(turnText(reply({ type: "actions", id: "t1", open: false, steps: [] }))).toBe("")
  })
})

describe("turnLive", () => {
  test("a reply that still streams or runs a step is live", () => {
    expect(turnLive(reply(md("Half a", true)))).toBe(true)
    expect(
      turnLive(reply({ type: "actions", id: "t1", open: false, steps: [], live: { type: "thinking", thinking: { label: "Thinking", open: false, onToggle: () => {} } } })),
    ).toBe(true)
  })

  test("a finished reply and a person's message are not", () => {
    expect(turnLive(reply(md("Done.")))).toBe(false)
    // A reply that waits for the person's answer is over.
    expect(turnLive(reply(md("Which one?"), { type: "waiting", label: "Waiting for your reply" }))).toBe(false)
    expect(turnLive({ type: "user", id: "u1", text: "hi" })).toBe(false)
  })
})
