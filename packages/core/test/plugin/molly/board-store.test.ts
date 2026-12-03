import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { make } from "@opencode/core/plugin/molly/board"
import { BoardStore } from "@opencode/core/plugin/molly/board-store"
import { MollyHome } from "@opencode/core/plugin/molly/home"

const counter = () => {
  let n = 0
  return () => `id${++n}`
}
const at = (now: number, newId = counter()): BoardStore.Context => ({ newId, now })
const entry = (key: string, extra: Partial<Parameters<typeof BoardStore.addInbox>[1]> = {}) => ({
  key,
  title: `title ${key}`,
  source: "nightly",
  project: "molly",
  body: "body",
  ...extra,
})
const fill = (keys: ReadonlyArray<string>, state = BoardStore.emptyState, time = 1) =>
  keys.reduce((current, key, index) => BoardStore.addInbox(current, entry(key, { time: time + index }), at(0)).state, state)

describe("board ideas", () => {
  test("adds newest first and keeps the optional directory only when given", () => {
    const newId = counter()
    const first = BoardStore.addIdea(BoardStore.emptyState, { title: "one", project: "molly" }, at(10, newId))
    const second = BoardStore.addIdea(first.state, { title: "two", project: "app", directory: "/work/app" }, at(20, newId))
    expect(second.state.ideas.map((idea) => idea.title)).toEqual(["two", "one"])
    expect(first.value).toEqual({ id: "id1", title: "one", project: "molly", created: 10 })
    expect("directory" in first.value).toBe(false)
    expect(second.value).toEqual({ id: "id2", title: "two", project: "app", directory: "/work/app", created: 20 })
  })

  test("removes by id; an unknown id changes nothing", () => {
    const newId = counter()
    const a = BoardStore.addIdea(BoardStore.emptyState, { title: "a", project: "p" }, at(1, newId))
    const b = BoardStore.addIdea(a.state, { title: "b", project: "p" }, at(2, newId))
    const removed = BoardStore.removeIdea(b.state, a.value.id)
    expect(removed.value).toBe(true)
    expect(removed.state.ideas.map((idea) => idea.title)).toEqual(["b"])
    const missing = BoardStore.removeIdea(removed.state, a.value.id)
    expect(missing.value).toBe(false)
    expect(missing.state).toBe(removed.state)
  })
})

describe("board inbox", () => {
  test("adds an unread item stamped with the time of the call unless it brings its own, newest first", () => {
    const newId = counter()
    const first = BoardStore.addInbox(BoardStore.emptyState, entry("a"), at(100, newId))
    expect(first.value).toEqual({ id: "id1", ...entry("a"), time: 100, read: false })
    const second = BoardStore.addInbox(first.state, entry("b", { time: 300 }), at(100, newId))
    const third = BoardStore.addInbox(second.state, entry("c", { time: 200 }), at(100, newId))
    expect(third.state.inbox.map((item) => item.key)).toEqual(["b", "c", "a"])
  })

  test("is idempotent by key: a stored key adds nothing and writes nothing", () => {
    const first = BoardStore.addInbox(BoardStore.emptyState, entry("a"), at(1))
    const again = BoardStore.addInbox(first.state, entry("a", { title: "other" }), at(2))
    expect(again.value).toBeNull()
    expect(again.state).toBe(first.state)
  })

  test("a dismissed key is not brought back by adding it again", () => {
    const added = BoardStore.addInbox(BoardStore.emptyState, entry("a"), at(1, counter()))
    const dismissed = BoardStore.dismiss(added.state, added.value!.id)
    expect(dismissed.value).toBe(true)
    expect(dismissed.state.inbox).toEqual([])
    expect(dismissed.state.seen).toEqual(["a"])
    const again = BoardStore.addInbox(dismissed.state, entry("a"), at(2))
    expect(again.value).toBeNull()
    expect(again.state).toBe(dismissed.state)
  })

  test("dismissing an unknown id changes nothing", () => {
    const state = fill(["a"])
    const result = BoardStore.dismiss(state, "nope")
    expect(result.value).toBe(false)
    expect(result.state).toBe(state)
  })

  test("marks one item read; unknown ids report false and an already read item is not rewritten", () => {
    const added = BoardStore.addInbox(BoardStore.emptyState, entry("a"), at(1, counter()))
    const id = added.value!.id
    const read = BoardStore.markRead(added.state, id)
    expect(read.value).toBe(true)
    expect(read.state.inbox[0]?.read).toBe(true)
    const twice = BoardStore.markRead(read.state, id)
    expect(twice.value).toBe(true)
    expect(twice.state).toBe(read.state)
    const missing = BoardStore.markRead(read.state, "nope")
    expect(missing.value).toBe(false)
    expect(missing.state).toBe(read.state)
  })

  test("dismissAll empties the inbox, counts it and remembers every key", () => {
    const state = fill(["a", "b", "c"])
    const result = BoardStore.dismissAll(state)
    expect(result.value).toBe(3)
    expect(result.state.inbox).toEqual([])
    expect([...result.state.seen].sort()).toEqual(["a", "b", "c"])
    expect(BoardStore.addInbox(result.state, entry("b"), at(9)).value).toBeNull()
    const empty = BoardStore.dismissAll(result.state)
    expect(empty.value).toBe(0)
    expect(empty.state).toBe(result.state)
  })

  test("keeps the 200 newest items and remembers the keys of the ones it dropped", () => {
    const keys = Array.from({ length: BoardStore.MAX_INBOX + 5 }, (_, index) => `k${index}`)
    const state = fill(keys)
    expect(state.inbox).toHaveLength(BoardStore.MAX_INBOX)
    expect(state.inbox[0]?.key).toBe(`k${BoardStore.MAX_INBOX + 4}`)
    expect(state.inbox.at(-1)?.key).toBe("k5")
    expect(state.seen).toEqual(["k0", "k1", "k2", "k3", "k4"])
    expect(BoardStore.addInbox(state, entry("k0", { time: 999_999 }), at(0)).value).toBeNull()
  })

  test("remembers at most the 500 most recent dismissed keys", () => {
    const keys = Array.from({ length: BoardStore.MAX_SEEN + 20 }, (_, index) => `d${index}`)
    // Dismiss in chunks, so the inbox limit is never what drops them.
    let state = BoardStore.emptyState
    for (let start = 0; start < keys.length; start += 100) {
      state = BoardStore.dismissAll(fill(keys.slice(start, start + 100), state, start + 1)).state
    }
    expect(state.seen).toHaveLength(BoardStore.MAX_SEEN)
    expect(state.seen.at(-1)).toBe(`d${BoardStore.MAX_SEEN + 19}`)
    expect(state.seen).not.toContain("d0")
    expect(BoardStore.addInbox(state, entry("d0"), at(0)).value).not.toBeNull()
    expect(BoardStore.addInbox(state, entry("d519"), at(0)).value).toBeNull()
  })
})

describe("board state file", () => {
  test("a missing or broken file is the empty state and never throws", () => {
    expect(BoardStore.decodeState(undefined)).toEqual(BoardStore.emptyState)
    expect(BoardStore.decodeState("")).toEqual(BoardStore.emptyState)
    expect(BoardStore.decodeState("{not json")).toEqual(BoardStore.emptyState)
    expect(BoardStore.decodeState("null")).toEqual(BoardStore.emptyState)
    expect(BoardStore.decodeState("[1,2]")).toEqual(BoardStore.emptyState)
    expect(BoardStore.decodeState('"text"')).toEqual(BoardStore.emptyState)
  })

  test("keeps the entries of an older or damaged file that still decode", () => {
    const idea = { id: "i1", title: "keep", project: "p", created: 1 }
    const text = JSON.stringify({
      ideas: [idea, { id: "i2" }, 7, null],
      inbox: "not a list",
      // no `seen`, as in a file from before it existed
    })
    expect(BoardStore.decodeState(text)).toEqual({ ideas: [idea], inbox: [], seen: [] })
  })

  test("round-trips through encode and decode", () => {
    const newId = counter()
    let state = BoardStore.addIdea(BoardStore.emptyState, { title: "a", project: "p", directory: "/d" }, at(1, newId)).state
    state = BoardStore.addInbox(state, entry("x", { time: 5 }), at(1, newId)).state
    state = BoardStore.dismiss(state, state.inbox[0]!.id).state
    state = BoardStore.addInbox(state, entry("y", { time: 6 }), at(1, newId)).state
    expect(BoardStore.decodeState(BoardStore.encodeState(state))).toEqual(state)
  })
})

describe("board file layer", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "molly-board-"))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const fresh = () => path.join(mkdtempSync(path.join(root, "t-")), "board", "state.json")

  test("a write is read back by a separate board over the same file, which creates the folder", async () => {
    const file = fresh()
    const writer = make(() => file)
    const idea = await Effect.runPromise(writer.ideas.add({ title: "persisted", project: "molly" }))
    expect(idea.changed).toBe(true)
    const reader = make(() => file)
    const listed = await Effect.runPromise(reader.ideas.list())
    expect(listed.map((item) => item.title)).toEqual(["persisted"])
    expect(listed[0]?.id).toBe(idea.value.id)
    // Only the state file is left: no temporary file stays behind.
    expect(readdirSync(path.dirname(file))).toEqual(["state.json"])
  })

  test("parallel adds are all kept", async () => {
    const file = fresh()
    const board = make(() => file)
    await Effect.runPromise(
      Effect.all(
        [
          ...Array.from({ length: 20 }, (_, index) => board.ideas.add({ title: `idea ${index}`, project: "p" })),
          ...Array.from({ length: 20 }, (_, index) => board.inbox.add(entry(`key ${index}`))),
        ],
        { concurrency: "unbounded" },
      ),
    )
    expect(await Effect.runPromise(board.ideas.list())).toHaveLength(20)
    expect(await Effect.runPromise(board.inbox.list())).toHaveLength(20)
  })

  test("a repeated key and an unknown id write nothing and report no change", async () => {
    const file = fresh()
    const board = make(() => file)
    const first = await Effect.runPromise(board.inbox.add(entry("a")))
    expect(first.changed).toBe(true)
    const before = readFileSync(file, "utf8")
    const again = await Effect.runPromise(board.inbox.add(entry("a")))
    expect(again).toEqual({ value: null, changed: false })
    expect(await Effect.runPromise(board.inbox.dismiss("nope"))).toEqual({ value: false, changed: false })
    expect(readFileSync(file, "utf8")).toBe(before)
  })

  test("a dismissed key stays dismissed across boards", async () => {
    const file = fresh()
    const item = (await Effect.runPromise(make(() => file).inbox.add(entry("a")))).value!
    await Effect.runPromise(make(() => file).inbox.dismiss(item.id))
    expect((await Effect.runPromise(make(() => file).inbox.add(entry("a")))).value).toBeNull()
    expect(await Effect.runPromise(make(() => file).inbox.list())).toEqual([])
  })

  test("a damaged file reads as an empty board and is replaced by the next write", async () => {
    const file = fresh()
    const board = make(() => file)
    await Effect.runPromise(board.ideas.add({ title: "first", project: "p" }))
    writeFileSync(file, "{broken")
    expect(await Effect.runPromise(board.ideas.list())).toEqual([])
    await Effect.runPromise(board.ideas.add({ title: "second", project: "p" }))
    expect((await Effect.runPromise(board.ideas.list())).map((idea) => idea.title)).toEqual(["second"])
  })

  test("the default location is board/state.json under MOLLY_HOME", () => {
    expect(MollyHome.board({ MOLLY_HOME: root })).toBe(path.join(root, "board"))
  })
})
