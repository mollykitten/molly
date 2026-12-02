import { afterEach, describe, expect, test } from "bun:test"
import { readdir, rm } from "node:fs/promises"
import { Home } from "../src/home.js"
import { Ledger } from "../src/ledger.js"
import { temp, changes } from "./fixture.js"

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
})
const setup = async () => {
  const t = await temp()
  cleanups.push(t.cleanup)
  return t.home
}

const target = "skills/demo/SKILL.md"
const read = (home: Home.Info) => Home.readText(Home.absolute(home, target))
const edit = (home: Home.Info, content: string | null, action: Ledger.Action = "patch") =>
  Ledger.write(home, { target, content, actor: "user", action })

describe("Ledger", () => {
  test("every write leaves an entry with before and after hashes and both blobs", async () => {
    const home = await setup()
    const first = await edit(home, "one", "create")
    const second = await edit(home, "two")
    expect(first.before).toBeNull()
    expect(first.after).toBe(Ledger.sha256("one"))
    expect(second.before).toBe(first.after)
    expect(await Ledger.getBlob(home, second.before!)).toBe("one")
    expect(await Ledger.getBlob(home, second.after!)).toBe("two")
    expect((await changes(home)).map((entry) => entry.id)).toEqual([first.id, second.id])
  })

  test("applies three edits, rolls back the middle one, and the file equals its recorded before-state", async () => {
    const home = await setup()
    await edit(home, "v1", "create")
    const middle = await edit(home, "v2")
    await edit(home, "v3")
    const rolled = await Ledger.rollback(home, middle.id)
    expect(await read(home)).toBe("v1")
    expect<string | null>(Ledger.sha256((await read(home))!)).toBe(middle.before)
    expect(rolled.action).toBe("rollback")
    expect(rolled.rollbackOf).toBe(middle.id)
    // The rollback is an entry like any other, so it can itself be undone.
    await Ledger.rollback(home, rolled.id)
    expect(await read(home)).toBe("v3")
  })

  test("rolling back a create deletes the file; rolling back a delete restores it", async () => {
    const home = await setup()
    const created = await edit(home, "hello", "create")
    const removed = await edit(home, null, "delete")
    expect(await read(home)).toBeUndefined()
    await Ledger.rollback(home, removed.id)
    expect(await read(home)).toBe("hello")
    await Ledger.rollback(home, created.id)
    expect(await read(home)).toBeUndefined()
    expect(await readdir(Home.skills(home))).toEqual([])
  })

  test("rollback of an unknown entry is refused", async () => {
    const home = await setup()
    await expect(Ledger.rollback(home, "l_nope")).rejects.toMatchObject({ code: "unknown-entry" })
  })

  test("a guard refusal writes nothing, not even a ledger entry", async () => {
    const home = await setup()
    await edit(home, "keep", "create")
    await expect(
      Ledger.write(home, {
        target,
        content: "nope",
        actor: "user",
        action: "patch",
        guard: () => new Ledger.Refusal("locked", "locked"),
      }),
    ).rejects.toMatchObject({ code: "locked" })
    expect(await read(home)).toBe("keep")
    expect((await changes(home)).length).toBe(1)
  })

  test("a torn final ledger line does not hide the entries before it", async () => {
    const home = await setup()
    await edit(home, "ok", "create")
    await Bun.write(Home.ledger(home), (await Home.readText(Home.ledger(home)))! + '{"id":"l_torn","ts":')
    expect((await changes(home)).length).toBe(1)
  })

  test("crash between ledger write and file write: the next start finishes the write", async () => {
    const home = await setup()
    await edit(home, "old", "create")
    // Simulate the crash: the ledger entry and blobs exist, the file was never written.
    await Ledger.withLock(home, () => Ledger.record(home, { target, content: "new", actor: "user", action: "patch" }))
    expect(await read(home)).toBe("old")
    const recovery = await Ledger.recover(home)
    expect(recovery.repaired.length).toBe(1)
    expect(recovery.drift).toEqual([])
    expect(await read(home)).toBe("new")
    // Recovering again has nothing left to do.
    expect((await Ledger.recover(home)).repaired).toEqual([])
  })

  test("crash during a delete is also rolled forward", async () => {
    const home = await setup()
    await edit(home, "old", "create")
    await Ledger.withLock(home, () => Ledger.record(home, { target, content: null, actor: "user", action: "delete" }))
    await Ledger.recover(home)
    expect(await read(home)).toBeUndefined()
  })

  test("a hand-edited file is reported as drift and left alone", async () => {
    const home = await setup()
    await edit(home, "recorded", "create")
    await Bun.write(Home.absolute(home, target), "edited by hand")
    const recovery = await Ledger.recover(home)
    expect(recovery.repaired).toEqual([])
    expect(recovery.drift.map((item) => item.target)).toEqual([target])
    expect(await read(home)).toBe("edited by hand")
  })

  test("concurrent writes are serialized and all recorded", async () => {
    const home = await setup()
    await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        Ledger.write(home, { target: `skills/s${index}/SKILL.md`, content: `c${index}`, actor: "agent", action: "create" }),
      ),
    )
    expect((await changes(home)).length).toBe(12)
    expect((await readdir(Home.skills(home))).length).toBe(12)
  })

  test("snapshot then restore puts the whole tree back, and the restore is itself undoable", async () => {
    const home = await setup()
    await Ledger.write(home, { target: "skills/a/SKILL.md", content: "a1", actor: "user", action: "create" })
    await Ledger.write(home, { target: "skills/b/SKILL.md", content: "b1", actor: "user", action: "create" })
    const snap = await Ledger.snapshot(home, "before bulk")
    await Ledger.write(home, { target: "skills/a/SKILL.md", content: "a2", actor: "user", action: "patch" })
    await Ledger.write(home, { target: "skills/b/SKILL.md", content: null, actor: "user", action: "delete" })
    await Ledger.write(home, { target: "skills/c/SKILL.md", content: "c1", actor: "user", action: "create" })

    await Ledger.restore(home, snap.id)
    expect(await Home.readText(Home.absolute(home, "skills/a/SKILL.md"))).toBe("a1")
    expect(await Home.readText(Home.absolute(home, "skills/b/SKILL.md"))).toBe("b1")
    expect(await Home.readText(Home.absolute(home, "skills/c/SKILL.md"))).toBeUndefined()

    // restore took a snapshot of the pre-restore tree, so we can go back.
    const all = await Ledger.snapshots(home)
    expect(all.length).toBe(2)
    await Ledger.restore(home, all.at(-1)!.id)
    expect(await Home.readText(Home.absolute(home, "skills/a/SKILL.md"))).toBe("a2")
    expect(await Home.readText(Home.absolute(home, "skills/c/SKILL.md"))).toBe("c1")
  })

  test("only the newest three snapshots are kept", async () => {
    const home = await setup()
    await Ledger.write(home, { target, content: "x", actor: "user", action: "create" })
    for (let index = 0; index < 5; index++) {
      await Ledger.snapshot(home, `s${index}`)
      await Bun.sleep(2)
    }
    expect((await Ledger.snapshots(home)).map((item) => item.label)).toEqual(["s2", "s3", "s4"])
  })

  test("a stale lock file from a dead process does not wedge the tree", async () => {
    const home = await setup()
    const lock = `${home.root}/.lock`
    await Bun.write(lock, "99999 0")
    const { utimes } = await import("node:fs/promises")
    const old = new Date(Date.now() - 120_000)
    await utimes(lock, old, old)
    await edit(home, "fine", "create")
    expect(await read(home)).toBe("fine")
  })

  test("sha256 is a plain SHA-256 (no Bun-only API)", () => {
    expect(Ledger.sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
  })

  test("a lock held by a live process is not taken, and a stale one is reclaimed exactly once", async () => {
    const home = await setup()
    const { utimes } = await import("node:fs/promises")
    const lock = `${home.root}/.lock`
    await Bun.write(lock, "1 1 stale")
    const old = new Date(Date.now() - 120_000)
    await utimes(lock, old, old)
    // Two writers race to reclaim the same stale lock; both complete, in order, and nothing is lost.
    await Promise.all([edit(home, "a", "create"), Ledger.write(home, { target: "skills/b/SKILL.md", content: "b", actor: "user", action: "create" })])
    expect(await read(home)).toBe("a")
    expect(await Home.readText(Home.absolute(home, "skills/b/SKILL.md"))).toBe("b")
    expect((await readdir(home.root)).filter((name) => name.startsWith(".lock"))).toEqual([])
  })

  test("releasing never removes a lock that now belongs to someone else", async () => {
    const home = await setup()
    await Ledger.withLock(home, async () => {
      // Another process reclaimed the lock after a long pause and holds its own now.
      await Bun.write(`${home.root}/.lock`, "42 1 someone-else")
    })
    expect(await Bun.file(`${home.root}/.lock`).text()).toBe("42 1 someone-else")
  })

  test("a fresh lock held by another process makes a waiter fail instead of stealing it", async () => {
    const home = await setup()
    await Bun.write(`${home.root}/.lock`, "42 1 live")
    const started = Date.now()
    await expect(Ledger.withLock(home, async () => 1)).rejects.toThrow("locked by another process")
    expect(Date.now() - started).toBeGreaterThanOrEqual(4_000)
    expect(await Bun.file(`${home.root}/.lock`).text()).toBe("42 1 live")
  }, 15_000)

  test("a damaged snapshot is skipped", async () => {
    const home = await setup()
    await Ledger.write(home, { target, content: "x", actor: "user", action: "create" })
    const good = await Ledger.snapshot(home, "good")
    await Bun.write(`${Home.snapshots(home)}/s_0000.json`, "{broken")
    expect((await Ledger.snapshots(home)).map((item) => item.id)).toEqual([good.id])
  })

  test("a skill removed by hand after a finished write is not brought back at the next start", async () => {
    const home = await setup()
    await edit(home, "evil", "create")
    await rm(Home.absolute(home, "skills/demo"), { recursive: true })
    const result = await Ledger.recover(home)
    expect(result.repaired).toEqual([])
    expect(result.drift.map((item) => item.target)).toEqual([target])
    expect(await read(home)).toBeUndefined()
  })

  test("a write that crashed after its ledger entry, before the file, is still finished", async () => {
    const home = await setup()
    await Ledger.withLock(home, () => Ledger.record(home, { target, content: "half", actor: "user", action: "create" }))
    expect((await Ledger.recover(home)).repaired.length).toBe(1)
    expect(await read(home)).toBe("half")
  })
})
