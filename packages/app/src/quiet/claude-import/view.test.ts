import { describe, expect, test } from "bun:test"
import type { Item, Report, Scan } from "./client"
import { NOTHING, canReplace, choicesOf, conflictKey, count, countIn, defaultAction, itemsOf, needsDecision, reconcile, setAction, summarize, tickable, toggle, toggleAll } from "./view"

const item = (key: string, over: Partial<Item> = {}): Item => ({
  key,
  kind: key.startsWith("agent") ? "agent" : key.startsWith("skill") ? "skill" : key.startsWith("mcp") ? "mcp" : "instructions",
  name: key.split(":").at(-1)!,
  source: "~/.claude/x",
  hash: `h-${key}`,
  preview: "",
  size: 1,
  conflict: "none",
  notes: [],
  secrets: [],
  ...over,
})

const scan = (items: Item[]): Scan => ({ items, problems: [], scanned: ["instructions", "agent", "skill", "mcp"] })

describe("grouping", () => {
  test("items of a kind by name, a project's servers after the global ones", () => {
    const s = scan([
      item("mcp:project:/a:zed", { project: { directory: "/a", exists: true } }),
      item("mcp:claude-code:beta"),
      item("mcp:claude-code:alpha"),
      item("agent:one.md"),
    ])
    expect(itemsOf(s, "mcp").map((entry) => entry.name)).toEqual(["alpha", "beta", "zed"])
    expect(itemsOf(s, "agent")).toHaveLength(1)
    expect(itemsOf(undefined, "agent")).toEqual([])
  })
})

describe("ticking", () => {
  const plain = item("agent:a.md")
  const same = item("agent:b.md", { conflict: "same" })
  const blocked = item("mcp:p:x", { blocked: "It carries a secret." })
  const exists = item("agent:c.md", { conflict: "exists" })
  const changed = item("agent:d.md", { conflict: "changed", importedAt: 5 })
  const builtin = item("agent:e.md", { conflict: "builtin" })

  test("nothing is ticked at first, and an item that is the same or blocked cannot be", () => {
    expect(count(NOTHING)).toBe(0)
    expect(tickable(plain)).toBe(true)
    expect(tickable(same)).toBe(false)
    expect(tickable(blocked)).toBe(false)
    expect(toggle(NOTHING, same)).toBe(NOTHING)
    expect(toggle(NOTHING, blocked)).toBe(NOTHING)
  })

  test("a ticked item gets the action that loses nothing", () => {
    expect(defaultAction(plain)).toBe("import")
    expect(defaultAction(exists)).toBe("keep-both")
    expect(defaultAction(builtin)).toBe("keep-both")
    expect(defaultAction(changed)).toBe("replace")
    expect(needsDecision(plain)).toBe(false)
    expect(toggle(NOTHING, exists).picked).toEqual({ "agent:c.md": "keep-both" })
  })

  test("toggling twice unticks; the action can be changed, but a conflict cannot go back to plain import", () => {
    const on = toggle(NOTHING, exists)
    expect(count(toggle(on, exists))).toBe(0)
    expect(setAction(on, exists, "replace").picked["agent:c.md"]).toBe("replace")
    expect(setAction(on, exists, "import")).toBe(on)
    expect(setAction(NOTHING, exists, "replace")).toBe(NOTHING)
  })

  test("tick all ticks what can be ticked, and unticks all when all were", () => {
    const list = [plain, same, exists, blocked]
    const all = toggleAll(NOTHING, list)
    expect(Object.keys(all.picked)).toEqual(["agent:a.md", "agent:c.md"])
    expect(count(toggleAll(all, list))).toBe(0)
    expect(countIn(all, list)).toBe(2)
  })
})

describe("reconcile and choices", () => {
  test("after a new scan, only items still there and still tickable stay ticked", () => {
    const before = toggleAll(NOTHING, [item("agent:a.md"), item("agent:b.md"), item("agent:c.md", { conflict: "exists" })])
    const after = reconcile(before, scan([item("agent:a.md", { conflict: "same" }), item("agent:c.md", { conflict: "exists" })]))
    expect(Object.keys(after.picked)).toEqual(["agent:c.md"])
  })

  test("choices carry the hash the screen showed, and only for ticked, tickable items", () => {
    const s = scan([item("agent:a.md", { hash: "AAA" }), item("agent:b.md", { hash: "BBB", conflict: "same" })])
    const picked = { picked: { "agent:a.md": "import" as const, "agent:b.md": "import" as const } }
    expect(choicesOf(picked, s)).toEqual([{ key: "agent:a.md", hash: "AAA", action: "import" }])
    expect(choicesOf(picked, undefined)).toEqual([])
  })
})

describe("words and the report", () => {
  test("an item's state key: blocked first, none says nothing", () => {
    expect(conflictKey(item("agent:a.md"))).toBeUndefined()
    expect(conflictKey(item("agent:a.md", { conflict: "builtin" }))).toBe("builtin")
    expect(conflictKey(item("agent:a.md", { conflict: "exists", blocked: "no" }))).toBe("blocked")
  })

  test("the report summary counts per kind", () => {
    const report: Report = {
      imported: [
        { key: "a", kind: "agent", name: "a", action: "import", into: "agent a", notes: [] },
        { key: "b", kind: "agent", name: "b", action: "import", into: "agent b", notes: [] },
        { key: "s", kind: "skill", name: "s", action: "replace", into: "skill s", notes: [] },
      ],
      skipped: [{ key: "x", kind: "mcp", name: "x", reason: "no" }],
    }
    expect(summarize(report)).toEqual({ imported: 3, skipped: 1, byKind: { instructions: 0, agent: 2, skill: 1, mcp: 0 } })
  })
})

describe("a built-in agent", () => {
  const builtin = item("agent:scout.md", { conflict: "builtin" })

  test("is never replaced: keep both is the only action, whatever was asked", () => {
    expect(canReplace(builtin)).toBe(false)
    expect(canReplace(item("agent:x.md", { conflict: "exists" }))).toBe(true)
    expect(canReplace(item("skill:user:s", { conflict: "builtin" }))).toBe(true)
    const on = toggle(NOTHING, builtin)
    expect(on.picked["agent:scout.md"]).toBe("keep-both")
    expect(setAction(on, builtin, "replace")).toBe(on)
    expect(reconcile({ picked: { "agent:scout.md": "replace" } }, scan([builtin])).picked["agent:scout.md"]).toBe("keep-both")
  })
})
