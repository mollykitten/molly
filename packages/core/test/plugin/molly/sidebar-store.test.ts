import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { MollyHome } from "@opencode/core/plugin/molly/home"
import { make, reachesApi } from "@opencode/core/plugin/molly/sidebar"
import { SidebarStore } from "@opencode/core/plugin/molly/sidebar-store"

const empty = SidebarStore.emptyState
const withSections = (...names: string[]) =>
  names.reduce((state, name) => SidebarStore.createSection(state, name, `sec_${name}`).state, empty)

describe("sidebar sections", () => {
  test("creates in order, trims the name and caps the count", () => {
    const first = SidebarStore.createSection(empty, "  Work  ", "a")
    expect(first.value).toEqual({ id: "a", name: "Work", collapsed: false })
    const second = SidebarStore.createSection(first.state, "Life", "b")
    expect(second.state.sections.map((section) => section.name)).toEqual(["Work", "Life"])

    let full = empty
    for (let i = 0; i < 50; i++) full = SidebarStore.createSection(full, `s${i}`, `id${i}`).state
    const over = SidebarStore.createSection(full, "one more", "x")
    expect(over.value).toBeUndefined()
    expect(over.state).toBe(full)
  })

  test("renames and folds; a no-op returns the same state", () => {
    const state = withSections("A", "B")
    const renamed = SidebarStore.renameSection(state, "sec_A", "Alpha")
    expect(renamed.state.sections[0]?.name).toBe("Alpha")
    expect(SidebarStore.renameSection(renamed.state, "sec_A", "Alpha").state).toBe(renamed.state)
    expect(SidebarStore.renameSection(state, "sec_nope", "x")).toEqual({ state, value: false })
    expect(SidebarStore.renameSection(state, "sec_A", "   ")).toEqual({ state, value: false })

    const folded = SidebarStore.collapseSection(state, "sec_B", true)
    expect(folded.state.sections.map((section) => section.collapsed)).toEqual([false, true])
    expect(SidebarStore.collapseSection(folded.state, "sec_B", true).state).toBe(folded.state)
  })

  test("reorders by the listed ids, keeps unlisted ones after them and ignores unknown ids", () => {
    const state = withSections("A", "B", "C")
    const next = SidebarStore.reorderSections(state, ["sec_C", "sec_nope", "sec_C"])
    expect(next.sections.map((section) => section.id)).toEqual(["sec_C", "sec_A", "sec_B"])
    expect(SidebarStore.reorderSections(state, ["sec_A", "sec_B", "sec_C"])).toBe(state)
  })

  test("removing a section returns its sessions to no section", () => {
    const state = SidebarStore.move(SidebarStore.move(withSections("A", "B"), ["s1", "s2"], "sec_A").state, ["s3"], "sec_B").state
    const removed = SidebarStore.removeSection(state, "sec_A")
    expect(removed.value).toBe(true)
    expect(removed.state.placement).toEqual({ s3: "sec_B" })
    expect(SidebarStore.removeSection(removed.state, "sec_A").value).toBe(false)
  })
})

describe("sidebar placement, pins and marks", () => {
  test("moves many sessions at once, moves them out with null and refuses an unknown section", () => {
    const state = withSections("A", "B")
    const moved = SidebarStore.move(state, ["s1", "s2", "s1"], "sec_A")
    expect(moved.state.placement).toEqual({ s1: "sec_A", s2: "sec_A" })
    expect(SidebarStore.move(moved.state, ["s1"], "sec_A").state).toBe(moved.state)
    expect(SidebarStore.move(moved.state, ["s1"], "sec_B").state.placement).toEqual({ s2: "sec_A", s1: "sec_B" })
    expect(SidebarStore.move(moved.state, ["s1", "s9"], null).state.placement).toEqual({ s2: "sec_A" })
    expect(SidebarStore.move(moved.state, ["s1"], "sec_nope")).toEqual({ state: moved.state, value: false })
  })

  test("session ids that look like object keys are plain data", () => {
    const state = SidebarStore.move(withSections("A"), ["constructor", "__proto__", "toString"], "sec_A").state
    expect(Object.keys(state.placement).sort()).toEqual(["__proto__", "constructor", "toString"])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    const back = SidebarStore.decodeState(SidebarStore.encodeState(state))
    expect(Object.keys(back.placement).sort()).toEqual(["__proto__", "constructor", "toString"])
  })

  test("pins newest first, does not repeat a pin and unpins in bulk", () => {
    const one = SidebarStore.pin(empty, ["a", "b"], true)
    expect(one.pinned).toEqual(["a", "b"])
    const two = SidebarStore.pin(one, ["c", "a"], true)
    expect(two.pinned).toEqual(["c", "a", "b"])
    expect(SidebarStore.pin(two, ["a"], true)).toBe(two)
    expect(SidebarStore.pin(two, ["zzz"], false)).toBe(two)
    expect(SidebarStore.pin(two, ["a", "c"], false).pinned).toEqual(["b"])
  })

  test("marks and clears unread by hand", () => {
    const marked = SidebarStore.setUnread(empty, ["a", "b"], true)
    expect(marked.unread).toEqual(["a", "b"])
    expect(SidebarStore.setUnread(marked, ["a"], true)).toBe(marked)
    expect(SidebarStore.setUnread(marked, ["a"], false).unread).toEqual(["b"])
    expect(SidebarStore.setUnread(marked, ["zzz"], false)).toBe(marked)
  })

  test("keeps at most MAX_MARKED pins and drops the oldest", () => {
    const ids = Array.from({ length: SidebarStore.MAX_MARKED + 5 }, (_, i) => `s${i}`)
    const state = SidebarStore.pin(empty, ids, true)
    expect(state.pinned.length).toBe(SidebarStore.MAX_MARKED)
  })

  test("a deleted session leaves no trace; an archived one keeps its section only", () => {
    const base = SidebarStore.setUnread(SidebarStore.pin(SidebarStore.move(withSections("A"), ["s1", "s2"], "sec_A").state, ["s1", "s2"], true), ["s1"], true)
    const deleted = SidebarStore.forget(base, ["s1"])
    expect(deleted.placement).toEqual({ s2: "sec_A" })
    expect(deleted.pinned).toEqual(["s2"])
    expect(deleted.unread).toEqual([])
    expect(SidebarStore.forget(deleted, ["s1"])).toBe(deleted)

    const archived = SidebarStore.archived(base, ["s1"])
    expect(archived.placement).toEqual({ s1: "sec_A", s2: "sec_A" })
    expect(archived.pinned).toEqual(["s2"])
    expect(archived.unread).toEqual([])
  })
})

describe("sidebar file", () => {
  test("a file that is not JSON, or not an object, is an empty sidebar", () => {
    expect(SidebarStore.decodeState(undefined)).toEqual(empty)
    expect(SidebarStore.decodeState("{nope")).toEqual(empty)
    expect(SidebarStore.decodeState("[1,2]")).toEqual(empty)
    expect(SidebarStore.decodeState("null")).toEqual(empty)
  })

  test("keeps what still decodes: bad sections, duplicate ids, placements in a missing section, non-string marks", () => {
    const state = SidebarStore.decodeState(
      JSON.stringify({
        sections: [{ id: "a", name: "Good", collapsed: true }, { id: "a", name: "Twin", collapsed: false }, { id: 3 }, { id: "b", name: "", collapsed: false }],
        placement: { s1: "a", s2: "gone", s3: 7 },
        pinned: ["p1", 4, "p1", "p2"],
        unread: "nope",
      }),
    )
    expect(state).toEqual({
      sections: [{ id: "a", name: "Good", collapsed: true }],
      placement: { s1: "a" },
      pinned: ["p1", "p2"],
      unread: [],
    })
  })
})

const dirs: string[] = []
afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })))
const temp = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "molly-sidebar-"))
  dirs.push(dir)
  return dir
}

describe("sidebar over a file", () => {
  test("every change is written whole; a no-op writes nothing and reports unchanged", async () => {
    const dir = temp()
    const file = path.join(dir, "sidebar", "state.json")
    const sidebar = make(() => file)

    const created = await Effect.runPromise(sidebar.createSection("Work"))
    expect(created.changed).toBe(true)
    const id = created.value!.id
    const first = readFileSync(file, "utf8")
    expect(readdirSync(path.dirname(file))).toEqual(["state.json"])

    const again = await Effect.runPromise(sidebar.collapseSection(id, false))
    expect(again).toEqual({ value: true, changed: false })
    expect(readFileSync(file, "utf8")).toBe(first)

    await Effect.runPromise(sidebar.move(["s1"], id))
    await Effect.runPromise(sidebar.pin(["s1"], true))
    expect(await Effect.runPromise(sidebar.state())).toMatchObject({ placement: { s1: id }, pinned: ["s1"] })
  })

  test("concurrent changes do not overwrite each other", async () => {
    const file = path.join(temp(), "state.json")
    const sidebar = make(() => file)
    await Effect.runPromise(Effect.all(Array.from({ length: 25 }, (_, i) => sidebar.pin([`s${i}`], true)), { concurrency: "unbounded" }))
    expect((await Effect.runPromise(sidebar.state())).pinned.length).toBe(25)
  })

  test("a file that cannot be read is an error, never an empty sidebar that the next write would replace", async () => {
    const dir = temp()
    const file = path.join(dir, "state.json")
    writeFileSync(path.join(dir, "keep.txt"), "x")
    // A directory in the place of the file: reading it fails with EISDIR, not ENOENT.
    const { mkdirSync } = await import("node:fs")
    mkdirSync(file)
    const sidebar = make(() => file)
    await expect(Effect.runPromise(sidebar.pin(["s1"], true))).rejects.toBeDefined()
  })

  test("lives under MOLLY_HOME/sidebar", () => {
    expect(MollyHome.sidebar({ MOLLY_HOME: "/x/home" })).toBe("/x/home/sidebar")
  })
})

describe("reachesApi", () => {
  test.each([
    "curl -X POST http://127.0.0.1:4096/api/rpc/molly.sidebar/session.archive -d '{}'",
    "curl http://localhost/api//rpc/molly.sidebar/state",
    "curl http://localhost/api/rpc%2Fmolly.sidebar%2Fsearch",
    "opencode rpc.call molly.sidebar search",
  ])("refuses %s", (command) => expect(reachesApi(command)).toBe(true))

  test.each(["ls -la", "curl http://localhost/api/rpc/molly.board/inbox.list", "echo molly.sidebar"])("lets %s through", (command) =>
    expect(reachesApi(command)).toBe(false),
  )
})
