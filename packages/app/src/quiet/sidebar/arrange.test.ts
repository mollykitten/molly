import { describe, expect, test } from "bun:test"
import { arrange, PINNED_KEY, sectionKey, type ArrangeEntry, type ServerFacts } from "./arrange"

const entry = (server: string, sessionID: string, project = "p1", always = false): ArrangeEntry => ({
  key: `${server}\0${sessionID}`,
  server,
  sessionID,
  project: { key: `${server}\n${project}`, name: project },
  always,
})

const facts = (partial: Partial<ServerFacts> = {}): ServerFacts => ({ sections: [], placement: {}, pins: [], ...partial })

const run = (
  entries: readonly ArrangeEntry[],
  servers: Record<string, ServerFacts>,
  extra: { folded?: string[]; expanded?: string[]; limit?: number } = {},
) =>
  arrange({
    entries,
    servers: new Map(Object.entries(servers)),
    folded: new Set(extra.folded),
    expanded: new Set(extra.expanded),
    limit: extra.limit ?? 8,
    pinnedName: "Pinned",
  })

const ids = (group: { entries: readonly ArrangeEntry[] }) => group.entries.map((item) => item.sessionID)

describe("arrange", () => {
  test("without pins or sections every project is a group in the order of its newest session", () => {
    const groups = run([entry("s", "a", "x"), entry("s", "b", "y"), entry("s", "c", "x")], { s: facts() })

    expect(groups.map((group) => [group.kind, group.name, ids(group)])).toEqual([
      ["project", "x", ["a", "c"]],
      ["project", "y", ["b"]],
    ])
  })

  test("pins come first, newest pin first, and leave their project", () => {
    const groups = run([entry("s", "a", "x"), entry("s", "b", "x"), entry("s", "c", "x")], { s: facts({ pins: ["c", "a"] }) })

    expect(groups.map((group) => [group.key, ids(group)])).toEqual([
      [PINNED_KEY, ["c", "a"]],
      ["s\nx", ["b"]],
    ])
  })

  test("a pin wins over a section", () => {
    const groups = run([entry("s", "a"), entry("s", "b")], {
      s: facts({ pins: ["a"], sections: [{ id: "r", name: "Review", collapsed: false }], placement: { a: "r", b: "r" } }),
    })

    expect(groups.map((group) => [group.kind, ids(group)])).toEqual([
      ["pinned", ["a"]],
      ["section", ["b"]],
    ])
  })

  test("sections keep the server's order, and an empty one stays", () => {
    const groups = run([entry("s", "a")], {
      s: facts({
        sections: [
          { id: "r1", name: "First", collapsed: false },
          { id: "r2", name: "Second", collapsed: true },
        ],
        placement: { a: "r1" },
      }),
    })

    expect(groups.map((group) => [group.name, group.total, group.collapsed])).toEqual([
      ["First", 1, false],
      ["Second", 0, true],
    ])
    expect(groups[0]?.key).toBe(sectionKey("s", "r1"))
    expect(groups[0]?.sectionID).toBe("r1")
  })

  test("a placement in a section that no longer exists falls back to the project", () => {
    const groups = run([entry("s", "a", "x")], { s: facts({ placement: { a: "gone" } }) })

    expect(groups.map((group) => group.kind)).toEqual(["project"])
  })

  test("a pin of a session that is not held is ignored", () => {
    const groups = run([entry("s", "a")], { s: facts({ pins: ["old"] }) })

    expect(groups.map((group) => group.kind)).toEqual(["project"])
  })

  test("the same session id on two servers is two sessions", () => {
    const groups = run([entry("s1", "a"), entry("s2", "a")], { s1: facts({ pins: ["a"] }), s2: facts() })

    expect(groups.map((group) => [group.kind, group.entries.map((item) => item.server)])).toEqual([
      ["pinned", ["s1"]],
      ["project", ["s2"]],
    ])
  })

  test("a long group shows its first rows and counts the rest", () => {
    const entries = Array.from({ length: 12 }, (_, index) => entry("s", `a${index}`))
    const [group] = run(entries, { s: facts() }, { limit: 8 })

    expect(group?.entries).toHaveLength(8)
    expect(group?.hidden).toBe(4)
    expect(group?.total).toBe(12)
    expect(group?.expanded).toBe(false)
  })

  test("a row that is open or waits shows past the limit", () => {
    const entries = Array.from({ length: 12 }, (_, index) => entry("s", `a${index}`, "p1", index === 10))
    const [group] = run(entries, { s: facts() }, { limit: 8 })

    expect(ids(group!)).toContain("a10")
    expect(group?.hidden).toBe(3)
  })

  test("an expanded group shows everything and offers to show less", () => {
    const entries = Array.from({ length: 12 }, (_, index) => entry("s", `a${index}`))
    const [group] = run(entries, { s: facts() }, { limit: 8, expanded: ["s\np1"] })

    expect(group?.entries).toHaveLength(12)
    expect(group?.hidden).toBe(0)
    expect(group?.expanded).toBe(true)
  })

  test("a group at the limit has no button", () => {
    const entries = Array.from({ length: 8 }, (_, index) => entry("s", `a${index}`))
    const [group] = run(entries, { s: facts() }, { limit: 8, expanded: ["s\np1"] })

    expect(group?.hidden).toBe(0)
    expect(group?.expanded).toBe(false)
  })

  test("pins always show in full", () => {
    const entries = Array.from({ length: 12 }, (_, index) => entry("s", `a${index}`))
    const [group] = run(entries, { s: facts({ pins: entries.map((item) => item.sessionID) }) }, { limit: 8 })

    expect(group?.kind).toBe("pinned")
    expect(group?.entries).toHaveLength(12)
    expect(group?.hidden).toBe(0)
  })

  test("folded project groups and the folded pins report it", () => {
    const groups = run([entry("s", "a", "x"), entry("s", "b", "y")], { s: facts({ pins: ["b"] }) }, { folded: ["s\nx", PINNED_KEY] })

    expect(groups.map((group) => [group.key, group.collapsed])).toEqual([
      [PINNED_KEY, true],
      ["s\nx", true],
    ])
  })
})
