import { describe, expect, test } from "bun:test"
import { formatTokens, formatWhen, memoryModel, type MemoryActions, type MemoryInput, type MemoryUi } from "./map"
import { englishText, NOW, sampleOverview } from "./testing"

const idle: MemoryUi = { tab: "skills", filter: "all", snapshots: false, errors: {} }

/** Every action records its name and arguments instead of doing anything. */
function recorder() {
  const calls: (readonly [string, ...(string | boolean | object)[]])[] = []

  const record =
    (name: string) =>
    (...args: (string | boolean | object)[]) =>
      void calls.push([name, ...args])

  const actions: MemoryActions = {
    tab: record("tab"),
    filter: record("filter"),
    decide: record("decide"),
    openCard: record("openCard"),
    inputCard: record("inputCard"),
    saveCard: record("saveCard"),
    closeCard: record("closeCard"),
    openSkill: record("openSkill"),
    inputSkill: record("inputSkill"),
    saveSkill: record("saveSkill"),
    closeSkill: record("closeSkill"),
    flag: record("flag"),
    undo: record("undo"),
    dismiss: record("dismiss"),
    unarchive: record("unarchive"),
    openFact: record("openFact"),
    inputFact: record("inputFact"),
    saveFact: record("saveFact"),
    closeFact: record("closeFact"),
    removeFact: record("removeFact"),
    snapshots: record("snapshots"),
    restore: record("restore"),
    openSettings: record("openSettings"),
    inputSettings: record("inputSettings"),
    saveSettings: record("saveSettings"),
    closeSettings: record("closeSettings"),
  }

  return { calls, actions }
}

const build = (overrides: Partial<MemoryInput> = {}) => {
  const { calls, actions } = recorder()
  const model = memoryModel({ overview: sampleOverview(), status: "ready", ui: idle, actions, text: englishText, now: NOW, ...overrides })

  return { model, calls }
}

describe("the Memory view model from the learner's overview", () => {
  test("the summary counts live skills and facts, names the new ones, and has no token saving", () => {
    const { model } = build()

    expect(model.summary).toEqual({ text: "3 skills, 1 new this week, 1 fact", accent: "1 new" })
    expect(model.topbar).toEqual({ title: "Memory", suffix: "Molly", note: "Last review 11:58" })
  })

  test("a waiting card names the skill, the session it came from, and the risk flags", () => {
    const { model } = build()
    const [skill, fact] = model.waiting.cards

    expect(model.waiting.count).toBe("2")
    expect(skill).toMatchObject({
      heading: "Remember a skill",
      name: "android-netswitch-race",
      from: "From: Tunnel drops on network switch.",
      flags: undefined,
    })
    expect(fact).toMatchObject({ heading: "Remember a fact", name: "user", body: "The user writes in Russian.", flags: "secret-like text" })
  })

  test("a skill row shows the badge, the use count only when it is above zero, and the actions of its state", () => {
    const { model } = build()
    const rows = model.skills?.rows ?? []

    expect(rows.map((row) => [row.name, row.badge?.label, row.usage])).toEqual([
      ["flutter-test-first", "Pinned", "acme-kit · used 14 times"],
      ["acme-proxy-migration", "Locked", undefined],
      ["acme-app-log-triage", "New", "acme-app · used 7 times"],
      ["dart-format-on-save", "Rolled back", "used 2 times"],
    ])
    expect(rows.map((row) => row.actions.map((link) => link.label))).toEqual([
      ["Edit", "Unpin"],
      ["Open", "Unlock"],
      ["Edit", "Pin"],
      ["Restore", "Delete"],
    ])
    expect(rows[3]?.dim).toBe(true)
  })

  test("the filters are All, New and Pinned: Rarely used needs data the learner does not have", () => {
    const { model } = build()

    expect(model.skills?.filters.map((filter) => filter.label)).toEqual(["All", "New", "Pinned"])
    expect(build({ ui: { ...idle, filter: "pinned" } }).model.skills?.rows.map((row) => row.name)).toEqual(["flutter-test-first"])
    expect(build({ ui: { ...idle, filter: "new" } }).model.skills?.rows.map((row) => row.name)).toEqual(["acme-app-log-triage"])
  })

  test("the history reads like the ledger, and offers Roll back, Restore or nothing as the row says", () => {
    const { model } = build()

    expect(model.history.rows.map((row) => [row.time, row.text, row.action?.label, row.dim])).toEqual([
      ["12:04", "Added skill android-netswitch-race", "Roll back", false],
      ["Tue", "Pinned skill acme-proxy-migration", undefined, false],
      ["Tue", "Rolled back: dart-format-on-save", "Restore", true],
      ["Mon", "Added a fact to acme-kit", "Roll back", false],
    ])
    expect(model.history.footer.text).toBe("2 snapshots kept, newest before approving 3 candidates")
  })

  test("the settings line reads the model, the cap and the folders", () => {
    const { model } = build()

    expect(model.settings.items.map((item) => [item.label, item.value])).toEqual([
      ["Review model", "anthropic/haiku-5.5"],
      ["Daily cap", "200k tokens"],
      ["Never learn in", "2 folders"],
    ])
  })

  test("the Facts tab lists facts with their store and session, and drops the skills section", () => {
    const { model } = build({ ui: { ...idle, tab: "facts" } })

    expect(model.skills).toBeUndefined()
    expect(model.facts?.rows).toMatchObject([{ origin: "acme-kit", text: "Builds go through fvm.", from: "From: Pin the SDK." }])
  })
})

describe("what a click calls", () => {
  test("Remember approves, Forget rejects, Edit opens the editor with the staged text", () => {
    const { model, calls } = build()
    const card = model.waiting.cards[0]!

    card.remember.onSelect?.()
    card.forget.onSelect?.()
    card.edit.onSelect?.()

    expect(calls).toEqual([
      ["decide", "cand_1", "approve"],
      ["decide", "cand_1", "reject"],
      ["openCard", "cand_1", "---\nname: android-netswitch-race\n---\nbody"],
    ])
  })

  test("the actions of a skill row name the skill and the flag", () => {
    const { model, calls } = build()
    const [pinned, locked, fresh, rolledBack] = model.skills?.rows ?? []

    pinned?.actions[1]?.onSelect?.()
    locked?.actions[0]?.onSelect?.()
    locked?.actions[1]?.onSelect?.()
    fresh?.actions[1]?.onSelect?.()
    rolledBack?.actions[0]?.onSelect?.()
    rolledBack?.actions[1]?.onSelect?.()

    expect(calls).toEqual([
      ["flag", "flutter-test-first", "pinned", false],
      ["openSkill", "acme-proxy-migration", "open"],
      ["flag", "acme-proxy-migration", "locked", false],
      ["flag", "acme-app-log-triage", "pinned", true],
      ["undo", "led_9", "skill:dart-format-on-save"],
      ["dismiss", "dart-format-on-save"],
    ])
  })

  test("a project skill is marked, keyed apart from a global one of the same name, and acted on by that key", () => {
    const overview = sampleOverview()
    const first = overview.skills[0]!
    const own = { ...first, project: "acme-kit", projectKey: "acme-kit-1a2b3c", pinned: false, locked: false, archived: true }
    const { model, calls } = build({ overview: { ...overview, skills: [first, own] } })
    const [global, local] = model.skills?.rows ?? []

    expect([global?.key, global?.scope]).toEqual([first.name, undefined])
    expect([local?.key, local?.scope]).toEqual([`acme-kit-1a2b3c/${first.name}`, "Project"])
    local?.actions[0]?.onSelect?.()
    expect(calls).toEqual([["unarchive", `acme-kit-1a2b3c/${first.name}`]])
  })

  test("a history row undoes its own entry, and a snapshot is restored by its id", () => {
    const { model, calls } = build({ ui: { ...idle, snapshots: true } })

    model.history.rows[0]?.action?.onSelect?.()
    model.history.rows[2]?.action?.onSelect?.()
    model.history.snapshots?.items[1]?.action.onSelect?.()

    expect(calls).toEqual([
      ["undo", "led_8", "history:led_8"],
      ["undo", "led_9", "history:led_9"],
      ["restore", "snap_1"],
    ])
  })

  test("a refusal becomes one warning line at the place of the action", () => {
    const { model } = build({
      ui: { ...idle, errors: { "card:cand_1": "The candidate changed since it was staged.", "skill:acme-proxy-migration": "skill is locked", "history:led_8": "newer change" } },
    })

    expect(model.waiting.cards[0]?.warning).toBe("The candidate changed since it was staged.")
    expect(model.waiting.cards[1]?.warning).toBeUndefined()
    expect(model.skills?.rows[1]?.warning).toBe("skill is locked")
    expect(model.history.rows[0]?.warning).toBe("newer change")
  })

  test("a locked skill opens read-only, and an unlocked one opens for editing with Save and Cancel", () => {
    const locked = build({ ui: { ...idle, skill: { name: "acme-proxy-migration", mode: "open", value: "text" } } }).model.skills?.rows[1]?.panel
    const editing = build({ ui: { ...idle, skill: { name: "flutter-test-first", mode: "edit" } } }).model.skills?.rows[0]?.panel

    expect(locked).toMatchObject({ readOnly: true, value: "text" })
    expect(locked?.actions.map((action) => action.label)).toEqual(["Close", "Pin"])
    expect(editing).toMatchObject({ readOnly: false, loading: "Loading the skill…" })
    expect(editing?.actions.map((action) => action.label)).toEqual(["Save", "Cancel", "Unpin", "Lock"])
  })
})

describe("an empty memory", () => {
  const empty = (): MemoryInput["overview"] => ({
    waiting: [],
    skills: [],
    facts: [],
    history: [],
    snapshots: [],
    settings: { enabled: true, auto: true, apply: "auto", dailyTokens: 200_000, usedTokens: 0, folders: 0, factInterval: 10, skillInterval: 10 },
  })

  test("keeps the chrome and says in one muted line what each section lacks", () => {
    const { model } = build({ overview: empty() })

    expect(model.summary).toEqual({ text: "0 skills, 0 facts", accent: undefined })
    expect(model.topbar.note).toBeUndefined()
    expect(model.waiting).toMatchObject({ count: "0", empty: "Nothing is waiting for you.", cards: [] })
    expect(model.skills).toMatchObject({ empty: "Nothing learned yet.", rows: [] })
    expect(model.history).toMatchObject({ empty: "Nothing has changed yet.", rows: [], footer: { text: "No snapshots yet" } })
    expect(model.history.footer.restore).toBeUndefined()
    expect(model.settings.items.map((item) => item.value)).toEqual(["Default", "200k tokens", "No folders"])
  })

  test("a learner that has not answered shows one line and no fake rows", () => {
    expect(build({ overview: undefined, status: "loading" }).model.message).toBe("Reading memory…")
    expect(build({ overview: undefined, status: "unavailable" }).model.message).toBe("Memory is not available on this server.")
    expect(build({ overview: undefined, status: "loading" }).model.waiting.cards).toEqual([])
  })
})

describe("formatting", () => {
  test("a time is the clock today, the weekday this week and the date before", () => {
    expect(formatWhen(new Date(2025, 11, 3, 9, 5).getTime(), NOW, "en-US")).toBe("09:05")
    expect(formatWhen(new Date(2025, 11, 1, 9, 5).getTime(), NOW, "en-US")).toBe("Mon")
    expect(formatWhen(new Date(2025, 10, 20, 9, 5).getTime(), NOW, "en-US")).toBe("Nov 20")
  })

  test("a token count is written the way the mockup writes it", () => {
    expect(formatTokens(200_000, "en-US")).toBe("200k")
    expect(formatTokens(1_500_000, "en-US")).toBe("1.5M")
    expect(formatTokens(800, "en-US")).toBe("800")
  })
})
