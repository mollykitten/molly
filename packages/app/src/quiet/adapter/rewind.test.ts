import { expect, test } from "bun:test"
import { rewindAsk, rewoundLines, type RewindSay } from "./rewind"

const say: RewindSay = {
  t: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
  plural: (key, count) => `${key}.${count === 1 ? "one" : "other"}`,
}

test("the question says the conversation goes back and, when files changed, which and how many", () => {
  const ask = rewindAsk({ files: ["a.ts", "b.ts"], working: false }, say)

  expect(ask.title).toBe("quiet.rewind.title")
  expect(ask.description).toBe("quiet.rewind.conversation quiet.rewind.files.other quiet.rewind.scope")
  expect(ask.files).toEqual(["a.ts", "b.ts"])
  expect(ask.more).toBeUndefined()
})

test("with no file changes the question says only the conversation goes back", () => {
  const ask = rewindAsk({ files: [], working: false }, say)

  expect(ask.description).toBe("quiet.rewind.conversation quiet.rewind.noFiles")
  expect(ask.files).toEqual([])
})

test("a running session is said to stop first, and a long list is cut", () => {
  const files = ["1", "2", "3", "4", "5", "6", "7"]
  const ask = rewindAsk({ files, working: true }, say)

  expect(ask.description.endsWith("quiet.rewind.running")).toBe(true)
  expect(ask.files).toEqual(["1", "2", "3", "4", "5"])
  expect(ask.more).toBe('quiet.rewind.more {"count":2}')
})

test("the line after a rewind counts the files put back, names the kept ones and says it is not final yet", () => {
  expect(rewoundLines({ files: 1, kept: 2 }, say)).toEqual([
    "quiet.rewound.files.one",
    "quiet.rewound.kept.other",
    "quiet.rewound.final",
  ])
  expect(rewoundLines({}, say)).toEqual(["quiet.rewound.noFiles", "quiet.rewound.final"])
  expect(rewoundLines({ files: 0, kept: 0 }, say)).toEqual(["quiet.rewound.noFiles", "quiet.rewound.final"])
})
