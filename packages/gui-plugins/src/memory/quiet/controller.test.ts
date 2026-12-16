import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createMemoryController, parseTokens, type MemoryClient, type MemoryRpc } from "./controller"
import { englishText, NOW, sampleOverview } from "./testing"

type Call = readonly [string, object]

/** A learner that answers from memory, records every call, and refuses what it is told to refuse. */
function fakeLearner(options: { refuse?: Record<string, string>; unavailable?: boolean } = {}) {
  const calls: Call[] = []
  let handler: (() => void) | undefined
  let stopped = false

  const answer =
    <Input extends object>(name: string) =>
    (input: Input) => {
      calls.push([name, input])
      const refusal = options.refuse?.[name]

      return refusal ? Promise.reject({ type: "refused", message: refusal }) : Promise.resolve({})
    }

  const rpc: MemoryRpc = {
    overview: (input) => {
      calls.push(["overview", input])

      return options.unavailable ? Promise.reject({ type: "rpc.unavailable", message: "no" }) : Promise.resolve(sampleOverview())
    },
    decide: answer("decide"),
    undo: answer("undo"),
    edit: answer("edit"),
    skill: (input) => {
      calls.push(["skill", input])

      return Promise.resolve({ content: `---\nname: ${input.name}\n---\ntext` })
    },
    saveSkill: answer("saveSkill"),
    flag: answer("flag"),
    dismiss: answer("dismiss"),
    unarchive: answer("unarchive"),
    saveFact: answer("saveFact"),
    removeFact: answer("removeFact"),
    restore: answer("restore"),
    configure: answer("configure"),
    events: {
      on: (_, next) => {
        handler = next

        return () => {
          stopped = true
        }
      },
    },
  }

  const client: MemoryClient = { rpc: () => rpc }

  return { client, calls, emit: () => handler?.(), stopped: () => stopped }
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20))

const mount = (learner: ReturnType<typeof fakeLearner>) =>
  createRoot((dispose) => ({ dispose, ...createMemoryController({ client: learner.client, directory: "/work", text: () => englishText, now: () => NOW }) }))

const names = (calls: readonly Call[]) => calls.map(([name]) => name)

describe("the Memory controller", () => {
  test("reads the overview once on mount, from the folder it was given", async () => {
    const learner = fakeLearner()
    const memory = mount(learner)
    expect(memory.status()).toBe("loading")
    await settle()

    expect(memory.status()).toBe("ready")
    expect(memory.overview()?.skills).toHaveLength(4)
    expect(learner.calls).toEqual([["overview", {}]])
    memory.dispose()
  })

  test("a learner that is not there reads as unavailable, not as an empty memory", async () => {
    const memory = mount(fakeLearner({ unavailable: true }))
    await settle()

    expect(memory.status()).toBe("unavailable")
    expect(memory.overview()).toBeUndefined()
    memory.dispose()
  })

  test("Remember and Forget send the card's id with the decision, then read again", async () => {
    const learner = fakeLearner()
    const memory = mount(learner)
    await settle()

    memory.actions.decide("cand_1", "approve")
    memory.actions.decide("cand_2", "reject")
    await settle()

    expect(learner.calls.filter(([name]) => name === "decide")).toEqual([
      ["decide", { id: "cand_1", decision: "approve" }],
      ["decide", { id: "cand_2", decision: "reject" }],
    ])
    expect(names(learner.calls).filter((name) => name === "overview").length).toBeGreaterThanOrEqual(2)
    memory.dispose()
  })

  test("Edit on a card saves the text with `edit` and does not approve", async () => {
    const learner = fakeLearner()
    const memory = mount(learner)
    await settle()

    memory.actions.openCard("cand_1", "old text")
    memory.actions.inputCard("new text")
    memory.actions.saveCard()
    await settle()

    expect(learner.calls.filter(([name]) => name !== "overview")).toEqual([["edit", { id: "cand_1", content: "new text" }]])
    expect(memory.ui.card).toBeUndefined()
    memory.dispose()
  })

  test("a skill is opened with `skill`, saved with `saveSkill`, and flagged with `flag`", async () => {
    const learner = fakeLearner()
    const memory = mount(learner)
    await settle()

    memory.actions.openSkill("flutter-test-first", "edit")
    await settle()
    expect(memory.ui.skill).toMatchObject({ name: "flutter-test-first", value: "---\nname: flutter-test-first\n---\ntext" })

    memory.actions.inputSkill("edited")
    memory.actions.saveSkill()
    memory.actions.flag("flutter-test-first", "locked", true)
    await settle()

    expect(learner.calls.filter(([name]) => name !== "overview")).toEqual([
      ["skill", { name: "flutter-test-first" }],
      ["saveSkill", { name: "flutter-test-first", content: "edited" }],
      ["flag", { name: "flutter-test-first", flag: "locked", value: true }],
    ])
    memory.dispose()
  })

  test("a project skill's key reaches the learner as its name and project", async () => {
    const learner = fakeLearner()

    const memory = mount(learner)
    await settle()

    memory.actions.unarchive("acme-kit-1a2b3c/release-notes")
    await settle()

    expect(learner.calls.filter(([name]) => name !== "overview")).toEqual([
      ["unarchive", { projectKey: "acme-kit-1a2b3c", name: "release-notes" }],
    ])
    memory.dispose()
  })

  test("Restore, Roll back, Delete and a snapshot call undo, dismiss and restore", async () => {
    const learner = fakeLearner()
    const memory = mount(learner)
    await settle()

    memory.actions.undo("led_9", "skill:dart-format-on-save")
    memory.actions.undo("led_8", "history:led_8")
    memory.actions.dismiss("dart-format-on-save")
    memory.actions.restore("snap_1")
    await settle()

    expect(learner.calls.filter(([name]) => name !== "overview")).toEqual([
      ["undo", { entry: "led_9" }],
      ["undo", { entry: "led_8" }],
      ["dismiss", { name: "dart-format-on-save" }],
      ["restore", { snapshot: "snap_1" }],
    ])
    memory.dispose()
  })

  test("a fact is edited and removed by its store and project key", async () => {
    const learner = fakeLearner()
    const memory = mount(learner)
    await settle()
    const fact = sampleOverview().facts[0]!

    memory.actions.openFact("k", fact.text)
    memory.actions.inputFact("Builds go through fvm 3.")
    memory.actions.saveFact(fact)
    memory.actions.removeFact(fact)
    await settle()

    expect(learner.calls.filter(([name]) => name !== "overview")).toEqual([
      ["saveFact", { store: "project", projectKey: "k1", old: "Builds go through fvm.", text: "Builds go through fvm 3." }],
      ["removeFact", { store: "project", projectKey: "k1", text: "Builds go through fvm." }],
    ])
    memory.dispose()
  })

  test("the review settings are sent as one `configure`; a cap that is not a number is not sent", async () => {
    const learner = fakeLearner()
    const memory = mount(learner)
    await settle()
    const settings = sampleOverview().settings

    memory.actions.openSettings(settings)
    memory.actions.inputSettings({ cap: "many", auto: false })
    memory.actions.saveSettings()
    await settle()
    expect(names(learner.calls)).not.toContain("configure")
    expect(memory.ui.errors.settings).toBe("That did not work. Try again.")

    memory.actions.inputSettings({ cap: "50k", model: " openrouter/cheap " })
    memory.actions.saveSettings()
    await settle()

    expect(learner.calls.filter(([name]) => name === "configure")).toEqual([
      ["configure", { enabled: true, auto: false, reviewModel: "openrouter/cheap", dailyTokens: 50_000 }],
    ])
    memory.dispose()
  })

  test("a refusal turns into one line at the place of the action, and the card stays", async () => {
    const learner = fakeLearner({ refuse: { decide: "The candidate changed since it was staged.", flag: "skill is locked" } })
    const memory = mount(learner)
    await settle()

    memory.actions.decide("cand_1", "approve")
    memory.actions.flag("acme-proxy-migration", "pinned", true)
    await settle()

    expect(memory.ui.errors).toEqual({
      "card:cand_1": "The candidate changed since it was staged.",
      "skill:acme-proxy-migration": "skill is locked",
    })
    memory.dispose()
  })

  test("a `changed` event reads the overview again once, and keeps an open editor", async () => {
    const learner = fakeLearner()
    const memory = mount(learner)
    await settle()
    memory.actions.openCard("cand_1", "typing")
    memory.actions.inputCard("typing more")

    learner.emit()
    learner.emit()
    learner.emit()
    await new Promise<void>((resolve) => setTimeout(resolve, 300))

    expect(names(learner.calls).filter((name) => name === "overview")).toHaveLength(2)
    expect(memory.ui.card).toEqual({ id: "cand_1", value: "typing more" })
    memory.dispose()
    expect(learner.stopped()).toBe(true)
  })
})

describe("parsing a token cap", () => {
  test("accepts digits with an optional k or m, and nothing else", () => {
    expect(parseTokens("200000")).toBe(200_000)
    expect(parseTokens(" 200k ")).toBe(200_000)
    expect(parseTokens("1.5M")).toBe(1_500_000)
    expect(parseTokens("0")).toBeUndefined()
    expect(parseTokens("lots")).toBeUndefined()
    expect(parseTokens("-5")).toBeUndefined()
  })
})
