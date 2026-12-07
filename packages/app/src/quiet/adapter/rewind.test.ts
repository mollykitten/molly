import { expect, test } from "bun:test"
import { rewindAsk, rewindBlocked, rewoundLines, undoneNotice, type RewindSay } from "./rewind"

const say: RewindSay = {
  t: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
  plural: (key, count) => `${key}.${count === 1 ? "one" : "other"}`,
}

test("the question says the conversation goes back and, when files changed, which and how many", () => {
  const ask = rewindAsk({ files: ["a.ts", "b.ts"], kept: [], edited: [], working: false }, say)

  expect(ask.title).toBe("quiet.rewind.title")
  expect(ask.description).toBe("quiet.rewind.conversation quiet.rewind.files.other quiet.rewind.scope")
  expect(ask.back).toEqual({ caption: undefined, files: ["a.ts", "b.ts"], more: undefined })
  expect(ask.stays.files).toEqual([])
})

test("files a sub-session changed too are counted and listed apart, under captions", () => {
  const ask = rewindAsk({ files: ["a.ts"], kept: ["b.ts", "c.ts"], edited: [], working: false }, say)

  expect(ask.description).toBe(
    "quiet.rewind.conversation quiet.rewind.files.one quiet.rewind.kept.other quiet.rewind.scope",
  )
  expect(ask.back).toEqual({ caption: "quiet.rewind.listBack", files: ["a.ts"], more: undefined })
  expect(ask.stays).toEqual({ caption: "quiet.rewind.listKept", files: ["b.ts", "c.ts"], more: undefined })
})

test("when a sub-session changed every file, nothing goes back and the question says what stays", () => {
  const ask = rewindAsk({ files: [], kept: ["b.ts"], edited: [], working: false }, say)

  expect(ask.description).toBe("quiet.rewind.conversation quiet.rewind.kept.one quiet.rewind.scope")
  expect(ask.back.files).toEqual([])
  expect(ask.stays.files).toEqual(["b.ts"])
})

test("with no file changes the question says only the conversation goes back", () => {
  const ask = rewindAsk({ files: [], kept: [], edited: [], working: false }, say)

  expect(ask.description).toBe("quiet.rewind.conversation quiet.rewind.noFiles")
  expect(ask.back.files).toEqual([])
  expect(ask.stays.files).toEqual([])
})

test("a running session is said to stop first, and a long list is cut", () => {
  const files = ["1", "2", "3", "4", "5", "6", "7"]
  const ask = rewindAsk({ files, kept: [], edited: [], working: true }, say)

  expect(ask.description.endsWith("quiet.rewind.running")).toBe(true)
  expect(ask.back.files).toEqual(["1", "2", "3", "4", "5"])
  expect(ask.back.more).toBe('quiet.rewind.more {"count":2}')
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

test("files the person changed after the agent's turn are counted and listed under their own caption", () => {
  const ask = rewindAsk({ files: ["a.ts"], kept: ["b.ts"], edited: ["c.ts", "d.ts"], working: false }, say)

  expect(ask.description).toBe(
    "quiet.rewind.conversation quiet.rewind.files.one quiet.rewind.kept.one quiet.rewind.edited.other quiet.rewind.scope",
  )
  expect(ask.back.caption).toBe("quiet.rewind.listBack")
  expect(ask.stays).toEqual({ caption: "quiet.rewind.listKept", files: ["b.ts"], more: undefined })
  expect(ask.edited).toEqual({ caption: "quiet.rewind.listEdited", files: ["c.ts", "d.ts"], more: undefined })
})

test("when only hand edits stay, the question still names the scope and the list says why", () => {
  const ask = rewindAsk({ files: [], kept: [], edited: ["c.ts"], working: false }, say)

  expect(ask.description).toBe("quiet.rewind.conversation quiet.rewind.edited.one quiet.rewind.scope")
  expect(ask.back.files).toEqual([])
  expect(ask.edited.caption).toBe("quiet.rewind.listEdited")
})

test("a rewind a working sub-session blocks says which one, or that one is working", () => {
  expect(rewindBlocked({ title: "Check the build" }, say)).toEqual({
    title: "quiet.rewind.blockedTitle",
    description: 'quiet.rewind.blockedNamed {"name":"Check the build"}',
  })
  expect(rewindBlocked({}, say)).toEqual({ title: "quiet.rewind.blockedTitle", description: "quiet.rewind.blocked" })
})

test("a rewind a background task blocks says so and names the button that stops it", () => {
  expect(rewindBlocked({ title: "Check the build", background: true }, say)).toEqual({
    title: "quiet.rewind.blockedTitle",
    description: 'quiet.rewind.blockedBackgroundNamed {"name":"Check the build"}',
    stop: "quiet.rewind.stopBackground",
    caption: "quiet.rewind.listBackground",
  })
  expect(rewindBlocked({ background: true }, say).description).toBe("quiet.rewind.blockedBackground")
})

test("the line after a rewind also counts the files that changed after the agent's turn", () => {
  expect(rewoundLines({ files: 1, edited: 1 }, say)).toEqual([
    "quiet.rewound.files.one",
    "quiet.rewound.edited.one",
    "quiet.rewound.final",
  ])
})

test("after Undo the notice counts the files left alone and names them, cutting a long list", () => {
  expect(undoneNotice(["a.ts", "b.ts"], say)).toEqual({
    title: "quiet.undone.title",
    description: "quiet.undone.kept.other a.ts, b.ts",
  })
  expect(undoneNotice(["1", "2", "3", "4", "5", "6"], say).description).toBe(
    'quiet.undone.kept.other 1, 2, 3, 4, 5 quiet.rewind.more {"count":1}',
  )
})
