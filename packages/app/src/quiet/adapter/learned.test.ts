import { describe, expect, test } from "bun:test"
import type { SessionMessageInfo } from "@opencode/client/promise"
import { learnedNotices } from "./learned-map"
import { buildQuietTurns, type QuietTurnsInput } from "./turns"

const t = (key: string) => key

const changes = [
  { entry: "l_fact", ts: 1500, kind: "fact" as const, name: "The user works on a Mac.", undoable: true, undone: false },
  { entry: "l_skill", ts: 5000, kind: "file" as const, name: "release-notes", file: "references/style.md", undoable: false, undone: true },
]

describe("notices of automatic changes", () => {
  const undone: string[] = []
  const lines = learnedNotices({ changes, failed: undefined, t, undo: (entry) => void undone.push(entry), open: () => undefined })

  test("say what kind of change it was, and offer Undo only while it can be taken back", () => {
    expect(lines.map((line) => [line.label, line.text, line.state])).toEqual([
      ["quiet.learned.fact", "The user works on a Mac.", undefined],
      ["quiet.learned.patch", "release-notes (references/style.md)", "quiet.learned.undone"],
    ])
    expect(lines[1].undo).toBeUndefined()
    lines[0].undo?.onSelect()
    expect(undone).toEqual(["l_fact"])
  })

  test("stand before the person's first message after the change, or at the end", () => {
    // SAFETY: placement reads only the id, the type, the text and the time of a message.
    const messages = [
      { id: "u1", type: "user", text: "first", time: { created: 1000 } },
      { id: "u2", type: "user", text: "second", time: { created: 2000 } },
    ] as SessionMessageInfo[]

    // SAFETY: the input fields left out belong to assistant steps, and these messages have none.
    const input = {
      messages,
      learned: lines,
      expanded: new Set(),
      onToggle: () => undefined,
      // SAFETY: the builder only passes the key through, so returning it is enough to assert on.
      t: t as QuietTurnsInput["t"],
      working: false,
    } as QuietTurnsInput

    const turns = buildQuietTurns(input)

    expect(turns.map((turn) => turn.id)).toEqual(["u1", "l_fact", "u2", "l_skill"])
  })
})
