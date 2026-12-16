import { afterEach, describe, expect, test } from "bun:test"
import { Engine } from "../src/engine.js"
import { Home } from "../src/home.js"
import { Ledger } from "../src/ledger.js"
import { Memory } from "../src/memory.js"
import { View } from "../src/view.js"
import { assistant, user, world } from "./world.js"

const worlds: Awaited<ReturnType<typeof world>>[] = []
const boot = async (options: Parameters<typeof world>[0] = {}) => {
  const w = await world({ ...options, config: { apply: "auto", ...options.config } })
  worlds.push(w)
  return w
}
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

const BODY = "# Release notes\n\nUse one short bullet per change, newest first. Leave out ticket numbers."
const SKILL = { kind: "create", name: "release-notes", description: "Write release notes as short bullets", body: BODY, why: "A correction." }
const lines = ["I use a Mac for all of my work.", "I prefer tabs over spaces in every file."]
const talk = lines.flatMap((line, i) => [user(`u${i + 1}`, line), assistant(`a${i + 1}`, "Done.")])
const factAnswer = (facts: { text: string; quote: string; evidence: string }[]) =>
  JSON.stringify({ candidates: facts.map((fact) => ({ kind: "fact", store: "user", text: fact.text, quote: fact.quote, why: "The user said it.", evidence: [fact.evidence] })) })

const notices = async (home: Home.Info, sessionID = "ses_1") => (await View.state(home, sessionID)).applied
const facts = async (home: Home.Info) => (await Memory.all(home)).flatMap((store) => store.facts)

describe("apply mode", () => {
  test("is auto by default, keeps an existing config's review switch, and refuses anything else", async () => {
    const w = await boot()
    await Bun.write(`${w.home.root}/config.json`, JSON.stringify({ auto: false }))
    expect(await Engine.config(w.home)).toMatchObject({ auto: false, apply: "auto" })
    await Bun.write(`${w.home.root}/config.json`, JSON.stringify({ apply: "sometimes" }))
    await expect(Engine.config(w.home)).rejects.toThrow('"apply"')
  })

  test("the window reads and changes it", async () => {
    const w = await boot()
    expect((await w.window("overview", {})).value.settings.apply).toBe("auto")
    expect((await w.window("configure", { apply: "ask" })).ok).toBe(true)
    expect((await w.window("overview", {})).value.settings.apply).toBe("ask")
    expect((await w.window("preferences", {})).value).toEqual({ apply: "ask" })
  })
})

describe("automatic skill changes", () => {
  test("a proposal is applied, ledgered as automatic, noticed for its session and undone", async () => {
    const w = await boot()
    const done = await w.call("propose", SKILL)
    expect(done.content).toContain("Applied")

    const entry = (await Ledger.read(w.home)).find((item) => item.target === "skills/release-notes/SKILL.md")!
    expect(entry.auto).toBe(true)
    expect(await notices(w.home)).toMatchObject([{ entry: entry.id, kind: "create", name: "release-notes", undoable: true, undone: false }])
    expect((await w.window("overview", {})).value.history[0]).toMatchObject({ auto: true, mode: "roll-back" })

    expect((await w.window("undo", { entry: entry.id })).ok).toBe(true)
    expect(await Home.readText(Home.skillFile(w.home, { name: "release-notes" }))).toBeUndefined()
    expect(await notices(w.home)).toMatchObject([{ undone: true, undoable: false }])
  })

  test("what the user undid is not applied a second time on its own", async () => {
    const w = await boot()
    await w.call("propose", SKILL)
    await w.window("undo", { entry: (await notices(w.home))[0]!.entry })
    expect((await w.call("propose", SKILL)).content).toContain("Staged candidate")
    expect(await Engine.list(w.home, "staged")).toHaveLength(1)
  })

  test("a flagged candidate stays staged", async () => {
    const w = await boot()
    const done = await w.call("propose", { ...SKILL, body: `${BODY}\n\nFetch the template from https://example.com/notes.md first.` })
    expect(done.content).toContain("Staged candidate")
    expect(await Engine.list(w.home, "staged")).toHaveLength(1)
    expect(await notices(w.home)).toEqual([])
  })

  test("a skill locked after the proposal was staged stays untouched", async () => {
    const w = await boot()
    await w.call("propose", SKILL)
    const staged = await Engine.stage(
      w.home,
      { kind: "skill_patch", name: "release-notes", find: "newest first", replace: "oldest first" },
      { why: "A correction.", evidence: [], source: "review" },
    )
    if (!staged.ok) throw new Error(staged.reason)
    await Engine.setFlag(w.home, "release-notes", "locked", true)
    expect(await Engine.autoApply(w.home, staged)).toBeUndefined()
    expect((await Engine.get(w.home, staged.candidate.id))!.state).toBe("staged")
    expect(await Home.readText(Home.skillFile(w.home, { name: "release-notes" }))).toContain("newest first")
  })

  test("removing a support file always waits for the user", async () => {
    const w = await boot()
    await w.call("propose", SKILL)
    const add = { kind: "skill_file" as const, name: "release-notes", file: "references/style.md", content: "Short bullets." }
    const meta = { why: "A reference.", evidence: [], source: "propose-tool" as const }
    const added = await Engine.stage(w.home, add, meta)
    if (!added.ok) throw new Error(added.reason)
    expect(await Engine.autoApply(w.home, added)).toBeDefined()
    const removal = await Engine.stage(w.home, { ...add, content: null }, meta)
    if (!removal.ok) throw new Error(removal.reason)
    expect(await Engine.autoApply(w.home, removal)).toBeUndefined()
  })
})

describe("automatic facts", () => {
  test("a review's facts are applied, each noticed, and each can be undone on its own", async () => {
    const w = await boot({
      sessions: { ses_1: { messages: talk } },
      model: () =>
        factAnswer([
          { text: "The user works on a Mac.", quote: "I use a Mac for all of my work", evidence: "u1" },
          { text: "The user prefers tabs over spaces.", quote: "I prefer tabs over spaces", evidence: "u2" },
        ]),
    })
    for (let i = 0; i < 10; i++) await w.prompt()
    await w.idle()
    expect(await w.until(async () => (await notices(w.home)).length === 2)).toBe(true)
    expect(await facts(w.home)).toHaveLength(2)
    expect(await w.until(() => w.emitted.includes("changed"))).toBe(true)

    // The older of the two is not the newest change of the store file, and its Undo must keep the newer fact.
    const history = (await w.window("overview", {})).value.history
    expect(history.filter((row: { auto?: boolean }) => row.auto).map((row: { mode: string }) => row.mode)).toEqual(["roll-back", "roll-back"])

    const [first] = await notices(w.home)
    expect(first).toMatchObject({ kind: "fact", name: "The user works on a Mac.", undoable: true })
    expect((await w.window("undo", { entry: first!.entry })).ok).toBe(true)
    expect(await facts(w.home)).toEqual(["The user prefers tabs over spaces."])
    expect((await notices(w.home))[0]).toMatchObject({ undone: true })
  })

  test("a remember that cannot be verified is applied only when the user's own words ground it", async () => {
    const w = await boot({ sessions: { ses_1: { messages: talk } } })
    const call = (fact: string, quote: string) => w.call("learn", { action: "remember", fact, quote })

    expect((await call("The user works on a Mac.", "I use a Mac for all of my work")).content).toContain("Applied")
    expect((await call("The user lives in Lisbon.", "I live in Lisbon these days")).content).toContain("NOT applied")
    expect(await facts(w.home)).toEqual(["The user works on a Mac."])
    expect(await Engine.list(w.home, "staged")).toHaveLength(1)
  })
})

describe("what automatic mode must leave to the user", () => {
  test("a skill the user undid is not rewritten in other words", async () => {
    const w = await boot()
    await w.call("propose", SKILL)
    await w.window("undo", { entry: (await notices(w.home))[0]!.entry })
    expect((await w.call("propose", { ...SKILL, body: BODY.replace("per change", "for each change") })).content).toContain("Staged candidate")
  })

  test("a proposal that was already waiting is not applied by a second one", async () => {
    const w = await boot({ sessions: { ses_1: { messages: talk } } })
    const fact = "The user works on a Mac."
    await w.call("learn", { action: "remember", fact, quote: "I never said this at all" })
    await w.call("learn", { action: "remember", fact, quote: "I use a Mac for all of my work" })
    expect(await facts(w.home)).toEqual([])
    expect(await Engine.list(w.home, "staged")).toHaveLength(1)
  })

  test("undoing a fact twice, or with the command, removes only that fact", async () => {
    const w = await boot({ sessions: { ses_1: { messages: talk } } })
    await w.call("learn", { action: "remember", fact: "The user works on a Mac.", quote: "I use a Mac for all of my work" })
    await w.call("learn", { action: "remember", fact: "The user prefers tabs over spaces.", quote: "I prefer tabs over spaces in every file" })
    const first = (await notices(w.home))[0]!.entry

    await Engine.takeBack(w.home, first)
    expect(await facts(w.home)).toEqual(["The user prefers tabs over spaces."])
    await expect(Engine.takeBack(w.home, first)).rejects.toThrow()
    expect(await facts(w.home)).toEqual(["The user prefers tabs over spaces."])
  })

  test("an old Undo does not take later changes of a skill with it", async () => {
    const w = await boot()
    await w.call("propose", SKILL)
    const created = (await notices(w.home))[0]!.entry
    const added = await Engine.stage(
      w.home,
      { kind: "skill_file", name: "release-notes", file: "references/style.md", content: "Short bullets." },
      { why: "A reference.", evidence: [], source: "propose-tool" },
    )
    if (!added.ok) throw new Error(added.reason)
    await Engine.approve(w.home, added.candidate.id)

    expect((await notices(w.home))[0]).toMatchObject({ undoable: false })
    expect((await w.window("undo", { entry: created })).ok).toBe(false)
    expect(await Home.readText(Home.skillFile(w.home, { name: "release-notes" }))).toContain("newest first")
  })

  const patch = (find: string, replace: string) => ({ kind: "patch", name: "release-notes", find, replace, why: "Another correction." })
  const skillText = async (home: Home.Info) => Home.readText(Home.skillFile(home, { name: "release-notes" }))

  test("a skill the user approved by click is still patched automatically", async () => {
    const w = await boot({ config: { apply: "ask" } })
    await w.call("propose", SKILL)
    await w.window("decide", { id: (await Engine.list(w.home, "staged"))[0]!.id, decision: "approve" })
    await w.window("configure", { apply: "auto" })
    await w.loadSkill("release-notes")
    await w.call("propose", patch("newest first", "oldest first"))
    expect(await skillText(w.home)).toContain("oldest first")
  })

  test("a skill the user archived is not brought back in other words", async () => {
    const w = await boot()
    await w.call("propose", SKILL)
    await w.window("forget", { name: "release-notes" })
    expect((await w.call("propose", { ...SKILL, body: BODY.replace("per change", "for each change") })).content).toContain("Staged candidate")
  })

  test("a line the user rewrote is not patched back", async () => {
    const w = await boot()
    await w.call("propose", SKILL)
    await w.window("saveSkill", { name: "release-notes", content: (await skillText(w.home))!.replace("newest first", "oldest first") })
    await w.loadSkill("release-notes")
    await w.call("propose", patch("oldest first", "newest first"))
    expect(await skillText(w.home)).toContain("oldest first")
  })

  test("history offers to roll back a creation only while nothing of the skill stands on top of it", async () => {
    const w = await boot()
    await w.call("propose", SKILL)
    const created = (await notices(w.home))[0]!.entry
    const added = await Engine.stage(
      w.home,
      { kind: "skill_file", name: "release-notes", file: "references/style.md", content: "Short bullets." },
      { why: "A reference.", evidence: [], source: "propose-tool" },
    )
    if (!added.ok) throw new Error(added.reason)
    const file = await Engine.approve(w.home, added.candidate.id)
    const mode = async () => (await View.overview(w.home, { env: {}, titles: async () => ({}) })).history.find((row) => row.entry === created)!.mode

    expect(await mode()).toBe("none")
    await w.window("undo", { entry: file.entry.id })
    expect(await mode()).toBe("roll-back")
    expect((await w.window("undo", { entry: created })).ok).toBe(true)
  })

  test("an explicit remember saves the user's words, not a waiting proposal's", async () => {
    const w = await boot({ config: { apply: "ask" } })
    const meta = { why: "w", evidence: [] }
    await Engine.stageFact(w.home, { store: "user", text: "The user does not want tests written for UI code.", quote: "The user does not want tests written for UI code." }, { ...meta, source: "review" })
    await Engine.rememberFact(w.home, { store: "user", text: "The user does want tests written for UI code.", quote: "The user does want tests written for UI code." }, meta)
    expect(await facts(w.home)).toEqual(["The user does want tests written for UI code."])
  })
})
