import { afterEach, describe, expect, test } from "bun:test"
import { Engine } from "../src/engine.js"
import { Home } from "../src/home.js"
import { Ledger } from "../src/ledger.js"
import { create, fields, meta } from "./fixture.js"
import { user, world } from "./world.js"

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
})
const boot = async (options: Parameters<typeof world>[0] = {}) => {
  const w = await world(options)
  cleanups.push(w.cleanup)
  return w
}
const changes = async (w: { home: Home.Info }) => (await Ledger.read(w.home)).filter((entry) => entry.action !== "applied")

const stageFact = (w: { home: Home.Info }, text: string) =>
  Engine.stageFact(w.home, { store: "user", text, quote: text }, { why: "w", evidence: [{ sessionID: "ses_1", messageID: "u1", why: "w" }], source: "review", project: "app" })

describe("the Memory screen's overview", () => {
  test("lists waiting candidates, skills with flags and usage, facts and history from the ledger", async () => {
    const w = await boot({ sessions: { ses_1: { title: "Tunnel drops on network switch" } } })
    await Engine.remember(w.home, create("flutter-test-first"), { ...meta, why: "w" })
    await Engine.setFlag(w.home, "flutter-test-first", "pinned", true)
    await Engine.recordUse(w.home, "flutter-test-first")
    await Engine.stage(w.home, create("release-notes"), { ...meta, source: "review" })
    const fact = await stageFact(w, "The user writes in Russian.")
    if (!fact.ok) throw new Error("no fact")
    await w.window("decide", { id: fact.candidate.id, decision: "approve" })

    const { ok, value } = await w.window("overview", {})
    expect(ok).toBe(true)
    expect(value.waiting).toEqual([
      expect.objectContaining({ kind: "create", name: "release-notes", sessions: [{ id: "ses_1", title: "Tunnel drops on network switch" }] }),
    ])
    expect(value.skills).toEqual([expect.objectContaining({ name: "flutter-test-first", pinned: true, locked: false, uses: 1, isNew: true, rolledBack: false })])
    expect(value.facts).toEqual([expect.objectContaining({ store: "user", text: "The user writes in Russian.", sessions: [{ id: "ses_1", title: "Tunnel drops on network switch" }] })])
    expect(value.history.map((row: { action: string; subject: string }) => `${row.action}:${row.subject}`)).toEqual(["create:fact", "pin:skill", "create:skill"])
    expect(value.history.map((row: { mode: string }) => row.mode)).toEqual(["roll-back", "none", "roll-back"])
    expect(value.settings).toMatchObject({ enabled: true, auto: true, dailyTokens: 200_000, usedTokens: 0, folders: 0, factInterval: 10, skillInterval: 10 })
  })

  test("a rolled-back skill is listed with the entry that restores it, until it is dismissed", async () => {
    const w = await boot()
    const done = await Engine.remember(w.home, create("dart-format"), { ...meta, why: "w" })
    if (!done.ok) throw new Error("no skill")
    await w.window("undo", { entry: done.entry.id })
    const gone = (await w.window("overview", {})).value.skills
    expect(gone).toEqual([expect.objectContaining({ name: "dart-format", rolledBack: true, description: fields().description })])
    // Restoring is rolling back the rollback.
    expect((await w.window("undo", { entry: gone[0].restore })).ok).toBe(true)
    expect(await Home.readText(Home.skillFile(w.home, "dart-format"))).toBeDefined()
    await w.window("undo", { entry: (await changes(w)).at(-1)!.id })
    expect((await w.window("dismiss", { name: "dart-format" })).ok).toBe(true)
    expect((await w.window("overview", {})).value.skills).toEqual([])
  })
})

describe("what the screen's buttons do", () => {
  test("Remember approves through the ledger and Forget rejects without a file", async () => {
    const w = await boot()
    await Engine.stage(w.home, create("alpha-skill"), { ...meta, source: "review" })
    await Engine.stage(w.home, create("beta-skill"), { ...meta, source: "review" })
    // Two candidates staged in the same millisecond have no fixed order, so pick them by name.
    const staged = await Engine.list(w.home, "staged")
    const first = staged.find((item) => item.name === "alpha-skill")
    const second = staged.find((item) => item.name === "beta-skill")
    expect((await w.window("decide", { id: first!.id, decision: "approve" })).ok).toBe(true)
    expect((await w.window("decide", { id: second!.id, decision: "reject" })).ok).toBe(true)
    expect((await Engine.get(w.home, first!.id))?.state).toBe("applied")
    expect((await Engine.get(w.home, second!.id))?.state).toBe("rejected")
    expect((await changes(w)).map((entry) => [entry.action, entry.target])).toEqual([["create", "skills/alpha-skill/SKILL.md"]])
    expect(w.emitted.filter((name) => name === "changed").length).toBe(2)
  })

  test("Edit changes the staged text, re-checks it, and does not approve", async () => {
    const w = await boot()
    await Engine.stage(w.home, create("alpha-skill"), { ...meta, source: "review" })
    const [staged] = await Engine.list(w.home, "staged")
    const edited = staged!.proposal.content.replace("newest first", "oldest first")
    expect((await w.window("edit", { id: staged!.id, content: edited })).ok).toBe(true)
    expect((await Engine.get(w.home, staged!.id))?.proposal.content).toContain("oldest first")
    expect((await Engine.get(w.home, staged!.id))?.state).toBe("staged")
    const broken = await w.window("edit", { id: staged!.id, content: "no frontmatter" })
    expect(broken).toMatchObject({ ok: false, error: { name: "refused" } })
    expect(await changes(w)).toEqual([])
  })

  test("pin and lock are recorded in the ledger, and a locked skill refuses an edit", async () => {
    const w = await boot()
    await Engine.remember(w.home, create("alpha-skill"), { ...meta, why: "w" })
    expect((await w.window("flag", { name: "alpha-skill", flag: "locked", value: true })).ok).toBe(true)
    expect((await w.window("flag", { name: "alpha-skill", flag: "pinned", value: true })).ok).toBe(true)
    expect((await changes(w)).map((entry) => entry.action)).toEqual(["create", "lock", "pin"])
    const text = (await w.window("skill", { name: "alpha-skill" })).value.content
    expect(await w.window("saveSkill", { name: "alpha-skill", content: text.replace("short bullet", "long bullet") })).toMatchObject({ ok: false, error: { message: expect.stringContaining("locked") } })
    await w.window("flag", { name: "alpha-skill", flag: "locked", value: false })
    expect((await w.window("saveSkill", { name: "alpha-skill", content: text.replace("short bullet", "long bullet") })).ok).toBe(true)
    expect(await Home.readText(Home.skillFile(w.home, "alpha-skill"))).toContain("long bullet")
    // A pinned skill cannot be forgotten.
    expect((await w.window("forget", { name: "alpha-skill" })).error?.message).toContain("pinned")
    // The flag entries have no target, so the edit stays the file's newest entry and can still be undone.
    const row = (await w.window("overview", {})).value.history.find((item: { action: string }) => item.action === "patch")
    expect(row.mode).toBe("roll-back")
  })

  test("a fact can be edited and removed, and the next history row undoes it", async () => {
    const w = await boot()
    const staged = await stageFact(w, "The user writes in Russian.")
    if (!staged.ok) throw new Error("no fact")
    await w.window("decide", { id: staged.candidate.id, decision: "approve" })
    expect((await w.window("saveFact", { store: "user", old: "The user writes in Russian.", text: "The user writes in Russian and English." })).ok).toBe(true)
    expect((await w.window("overview", {})).value.facts[0].text).toBe("The user writes in Russian and English.")
    expect((await w.window("removeFact", { store: "user", text: "The user writes in Russian and English." })).ok).toBe(true)
    expect((await w.window("overview", {})).value.facts).toEqual([])
    const [latest] = (await w.window("overview", {})).value.history
    expect(latest).toMatchObject({ action: "delete", subject: "fact", name: "user", mode: "roll-back" })
    await w.window("undo", { entry: latest.entry })
    expect((await w.window("overview", {})).value.facts[0].text).toBe("The user writes in Russian and English.")
  })

  test("a snapshot taken before a bulk approve can be restored", async () => {
    const w = await boot()
    await Engine.stage(w.home, create("alpha-skill"), { ...meta, source: "review" })
    await Engine.stage(w.home, create("beta-skill"), { ...meta, source: "review" })
    const done = await Engine.approveAll(w.home)
    const snapshot = (await w.window("overview", {})).value.snapshots[0]
    expect(snapshot.id).toBe(done.snapshot!.id)
    expect((await w.window("restore", { snapshot: snapshot.id })).ok).toBe(true)
    expect(await Engine.skills(w.home)).toEqual([])
  })

  test("the settings are written to config.json and read back; a bad value is refused and changes nothing", async () => {
    const w = await boot()
    expect((await w.window("configure", { auto: false, reviewModel: "openrouter/some-cheap-model", dailyTokens: 50_000, disabledDirectories: ["/work/private"] })).ok).toBe(true)
    expect((await w.window("overview", {})).value.settings).toMatchObject({ auto: false, model: "openrouter/some-cheap-model", dailyTokens: 50_000, folders: 1 })
    expect(await w.window("configure", { disabledDirectories: ["relative/dir"] })).toMatchObject({ ok: false })
    expect((await w.window("overview", {})).value.settings.folders).toBe(1)
  })

  test("the session view still lists only this session's candidates, skills only in Learned today", async () => {
    const w = await boot({ sessions: { ses_1: { messages: [user("u1", "hi")] } } })
    const fact = await stageFact(w, "The user writes in Russian.")
    if (!fact.ok) throw new Error("no fact")
    const read = await w.window("state", { sessionID: "ses_1" })
    expect(read.value.staged).toEqual([expect.objectContaining({ kind: "fact", name: "The user writes in Russian." })])
    await w.window("decide", { id: fact.candidate.id, decision: "approve" })
    expect((await w.window("state", { sessionID: "ses_1" })).value.today).toEqual([])
  })
})
