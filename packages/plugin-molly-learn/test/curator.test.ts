import { afterEach, describe, expect, test } from "bun:test"
import { Curator } from "../src/curator.js"
import { Engine } from "../src/engine.js"
import { Home } from "../src/home.js"
import { Ledger } from "../src/ledger.js"
import { View } from "../src/view.js"
import { create, meta, temp } from "./fixture.js"

const DAY = 86_400_000
const HOUR = 3_600_000

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
})

/** A home with learned skills the curator has already seen at `start`. Ledger times are real, so fake clocks only run forward. */
async function world(names: readonly string[] = ["release-notes"]) {
  const t = await temp()
  cleanups.push(t.cleanup)
  for (const name of names) {
    const done = await Engine.remember(t.home, create(name), meta)
    if (!done.ok) throw new Error(done.reason)
  }
  const start = Date.now()
  await Curator.claim(t.home, start)
  return { ...t, start, at: (days: number) => start + days * DAY }
}

const read = (home: Home.Info, name: string) => Home.readText(Home.skillFile(home, name))
const archived = (home: Home.Info, name: string) => Home.readText(Home.absolute(home, `archive/skills/${name}/SKILL.md`))
const options = { env: {}, titles: async () => ({}) }

describe("when the pass runs", () => {
  test("the first pass waits a full interval, then it needs two idle hours", async () => {
    const t = await world()
    expect(await Curator.claim(t.home, t.start + 167 * HOUR)).toBe(false)
    await Curator.markPrompt(t.home, t.start + 168 * HOUR)
    expect(await Curator.claim(t.home, t.start + 169 * HOUR)).toBe(false)
    expect(await Curator.claim(t.home, t.start + 170 * HOUR)).toBe(true)
    // Claimed: nothing else starts one for another interval.
    expect(await Curator.claim(t.home, t.start + 171 * HOUR)).toBe(false)
    expect(await Curator.claim(t.home, t.start + 170 * HOUR + 168 * HOUR)).toBe(true)
  })

  test("nothing is learned, or it is switched off: nothing runs and nothing is written", async () => {
    const t = await temp()
    cleanups.push(t.cleanup)
    expect(await Curator.claim(t.home)).toBe(false)
    expect(await Curator.state(t.home)).toEqual({})

    const off = await world()
    await Engine.configure(off.home, { curator: { enabled: false } })
    expect(await Curator.claim(off.home, off.at(400))).toBe(false)
  })

  test("a patch of one curator setting keeps the others, and the interval is configurable", async () => {
    const t = await world()
    await Engine.configure(t.home, { curator: { staleDays: 3 } })
    await Engine.configure(t.home, { curator: { archiveDays: 5 }, curatorIntervalHours: 1 })
    const settings = await Engine.config(t.home)
    expect(settings.curator).toEqual({ enabled: true, staleDays: 3, archiveDays: 5 })
    expect(await Curator.claim(t.home, t.start + 3 * HOUR)).toBe(true)
    await expect(Engine.configure(t.home, { curator: { staleDays: 0 } })).rejects.toThrow("curator.staleDays")
  })
})

describe("the pass", () => {
  test("unused 14 days is stale, 30 days is archived, and pinned and locked skills are left alone", async () => {
    const t = await world(["release-notes", "pinned-skill", "locked-skill"])
    await Engine.setFlag(t.home, "pinned-skill", "pinned", true)
    await Engine.setFlag(t.home, "locked-skill", "locked", true)

    const early = await Curator.run(t.home, t.at(13))
    expect([early.stale, early.archive]).toEqual([[], []])

    const middle = await Curator.run(t.home, t.at(15))
    expect(middle.stale.map((item) => item.ref.name)).toEqual(["release-notes"])
    expect(await Curator.staleKeys(t.home)).toEqual(new Set(["release-notes"]))
    expect(middle.snapshot).toBeUndefined()
    expect((await Ledger.read(t.home)).filter((entry) => entry.action === "stale").map((entry) => entry.note)).toEqual(["release-notes"])

    const late = await Curator.run(t.home, t.at(31))
    expect(late.archive.map((item) => item.ref.name)).toEqual(["release-notes"])
    expect(late.snapshot).toBeDefined()
    expect(await read(t.home, "release-notes")).toBeUndefined()
    expect(await archived(t.home, "release-notes")).toContain("name: release-notes")
    expect(await read(t.home, "pinned-skill")).toBeDefined()
    expect(await read(t.home, "locked-skill")).toBeDefined()
    expect((await Ledger.read(t.home)).find((entry) => entry.move === "archive")?.actor).toBe("system")
  })

  test("a load keeps a skill, and a load after the stale mark lifts it", async () => {
    const t = await world(["release-notes", "used-skill"])
    await Curator.run(t.home, t.at(15))
    await Engine.recordUse(t.home, "used-skill", t.at(16))
    expect(await Curator.staleKeys(t.home)).toEqual(new Set(["release-notes"]))
    const late = await Curator.run(t.home, t.at(31))
    expect(late.archive.map((item) => item.ref.name)).toEqual(["release-notes"])
    expect(late.stale.map((item) => item.ref.name)).toEqual(["used-skill"])
  })

  test("/learn restore brings an archived skill back, and it is not archived again at once", async () => {
    const t = await world()
    await Curator.run(t.home, t.at(31))
    await Engine.unarchive(t.home, "release-notes")
    expect(await read(t.home, "release-notes")).toContain("name: release-notes")
    expect(await archived(t.home, "release-notes")).toBeUndefined()
    // Restoring is a change to the skill's file, so its age starts over (ledger times are real time).
    expect((await Curator.plan(t.home, Date.now() + DAY)).archive).toEqual([])
    await expect(Engine.unarchive(t.home, "release-notes")).rejects.toThrow("no archived skill")
  })

  test("one rollback undoes a whole archive, and the snapshot undoes the pass", async () => {
    const t = await world(["release-notes", "second-skill"])
    const before = await read(t.home, "release-notes")
    const done = await Curator.run(t.home, t.at(31))

    const entry = (await Ledger.read(t.home)).find((item) => item.move === "archive" && item.target === "skills/release-notes/SKILL.md")!
    await Engine.rollback(t.home, entry.id)
    expect(await read(t.home, "release-notes")).toBe(before!)
    expect(await archived(t.home, "release-notes")).toBeUndefined()
    expect(await read(t.home, "second-skill")).toBeUndefined()

    await Engine.restore(t.home, done.snapshot!)
    expect(await read(t.home, "second-skill")).toBeDefined()
    expect(await archived(t.home, "second-skill")).toBeUndefined()
  })

  test("a dry run changes no skill and lists overlapping skills", async () => {
    const t = await world(["release-notes", "release-summary"])
    const found = await Curator.dryRun(t.home, t.at(31))
    expect(found.archive).toHaveLength(2)
    expect(found.merges.map((item) => item.skills)).toEqual([["release-notes", "release-summary"]])
    expect(await read(t.home, "release-notes")).toBeDefined()
    expect(await Home.readText(Curator.reportFile(t.home))).toContain("merge `release-notes` and `release-summary`?")
  })

  test("the Memory screen shows stale and archived skills, and the history offers the undo", async () => {
    const t = await world()
    await Curator.run(t.home, t.at(15))
    expect((await View.overview(t.home, options)).skills).toMatchObject([{ name: "release-notes", stale: true }])

    await Curator.run(t.home, t.at(31))
    const shown = await View.overview(t.home, options)
    expect(shown.skills).toMatchObject([{ name: "release-notes", archived: true, rolledBack: false }])
    expect(shown.history[0]).toMatchObject({ action: "archive", name: "release-notes", mode: "roll-back" })
    expect(shown.history.filter((row) => row.action === "archive")).toHaveLength(1)
  })
})
