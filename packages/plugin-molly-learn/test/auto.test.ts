import { afterEach, describe, expect, test } from "bun:test"
import { Auto } from "../src/auto.js"
import { Engine } from "../src/engine.js"
import { Memory } from "../src/memory.js"
import { assistant, idle, user, world } from "./world.js"

const worlds: Awaited<ReturnType<typeof world>>[] = []
const boot = async (options: Parameters<typeof world>[0] = {}) => {
  const w = await world(options)
  worlds.push(w)
  return w
}
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

/** Ten user turns, as the default counter wants. `lines` are the user's messages; the assistant answers each one. */
const talk = (lines: string[]) => lines.flatMap((line, i) => [user(`u${i + 1}`, line), assistant(`a${i + 1}`, "Done.")])
const CHAT = ["hi", "thanks", "ok", "cool", "nice", "great", "got it", "thanks again", "sounds good", "bye"]
const STYLE = [
  "Please write the release notes for 2.4.",
  "No, make them short bullets, newest change first, and no ticket numbers.",
  ...CHAT.slice(0, 8),
]

const SKILL_ANSWER = JSON.stringify({
  candidates: [
    {
      kind: "create",
      name: "release-notes",
      description: "Write release notes as short bullets, newest change first",
      body: "# Release notes\n\nUse one short bullet per change, newest first. Leave out ticket numbers: readers do not follow them.",
      why: "The user corrected the format of release notes.",
      evidence: ["u2"],
    },
  ],
})

/** The user's ten prompts, then the session goes idle: what the host does after a long enough conversation. */
async function conversation(w: Awaited<ReturnType<typeof world>>, sessionID = "ses_1", turns = 10) {
  for (let i = 0; i < turns; i++) await w.prompt(sessionID)
  await w.idle(sessionID)
}

describe("counters and the queue", () => {
  test("a fact review is due after ten user turns and a skill review after ten tool iterations", () => {
    const counters = new Auto.Counters()
    const limits = { facts: 10, skills: 10 }
    for (let i = 0; i < 9; i++) counters.turn("s")
    expect(counters.due("s", limits)).toBeUndefined()
    counters.turn("s")
    expect(counters.due("s", limits)).toEqual({ sessionID: "s", facts: true, skills: false })
    for (let i = 0; i < 10; i++) counters.tool("s")
    const job = counters.due("s", limits)!
    expect(job).toEqual({ sessionID: "s", facts: true, skills: true })
    counters.take(job)
    expect(counters.counts("s")).toEqual({ turns: 0, tools: 0 })
    counters.restore(job, limits)
    expect(counters.due("s", limits)).toEqual(job)
  })

  test("the queue keeps one job per session and drops the oldest when it overflows", () => {
    const queue = new Auto.Queue()
    queue.push({ sessionID: "a", facts: true, skills: false })
    queue.push({ sessionID: "a", facts: false, skills: true })
    expect(queue.size).toBe(1)
    expect(queue.shift()).toEqual({ sessionID: "a", facts: true, skills: true })
    for (let i = 0; i < Auto.MAX_QUEUE + 3; i++) queue.push({ sessionID: `s${i}`, facts: true, skills: false })
    expect(queue.size).toBe(Auto.MAX_QUEUE)
    expect(queue.shift()?.sessionID).toBe("s3")
  })

  test("a prompt that names an automation, or marks a run unattended, is unattended", () => {
    expect(Auto.unattended({ automation: { id: "a1" } })).toBe(true)
    expect(Auto.unattended({ unattended: true })).toBe(true)
    expect(Auto.unattended({ source: "molly-learn" })).toBe(false)
    expect(Auto.unattended(undefined)).toBe(false)
  })
})

describe("the background review", () => {
  test("a scripted style correction yields exactly one candidate, routed to a skill, with the user's message as evidence", async () => {
    const w = await boot({ sessions: { ses_1: { messages: talk(STYLE) } }, model: () => SKILL_ANSWER })
    await conversation(w)
    expect(await w.until(async () => (await Engine.list(w.home, "staged")).length === 1)).toBe(true)
    const [only] = await Engine.list(w.home, "staged")
    expect(only).toMatchObject({ kind: "skill_create", name: "release-notes", source: "review" })
    expect(only!.evidence).toEqual([expect.objectContaining({ sessionID: "ses_1", messageID: "u2" })])
    expect(w.calls).toHaveLength(1)
    // A review only stages: nothing was written to the skills or the memory stores.
    expect(await Engine.skills(w.home)).toEqual([])
    expect(await Memory.all(w.home)).toEqual([])
    expect((await Engine.reviewState(w.home)).candidates).toBe(1)
  })

  test("chit-chat yields no candidate, even when the model invents one", async () => {
    const invented = JSON.stringify({
      candidates: [
        { kind: "fact", store: "user", text: "The user loves pizza.", quote: "I really love pizza", why: "mentioned food", evidence: ["u1"] },
        { kind: "create", name: "small-talk", description: "Be friendly", body: "Say hello back.", why: "friendly user", evidence: ["a1"] },
      ],
    })
    const w = await boot({ sessions: { ses_1: { messages: talk(CHAT) } }, model: () => invented })
    await conversation(w)
    expect(await w.until(() => w.state.finished === 1)).toBe(true)
    await w.sleep(50)
    expect(await Engine.list(w.home)).toEqual([])
  })

  test("the model is asked for facts only when the fact counter was due", async () => {
    const w = await boot({ sessions: { ses_1: { messages: talk(CHAT) } } })
    for (let i = 0; i < 10; i++) await w.toolDone("ses_1")
    await w.idle()
    expect(await w.until(() => w.calls.length === 1)).toBe(true)
    expect(w.calls[0]!.prompt).toContain('"kind": "create"')
    expect(w.calls[0]!.prompt).not.toContain('"kind": "fact"')
  })

  test("the hook returns at once: it only enqueues, and the review is not awaited", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const w = await boot({ sessions: { ses_1: { messages: talk(STYLE) } }, model: async () => (await gate, SKILL_ANSWER) })
    for (let i = 0; i < 10; i++) await w.prompt()
    const started = performance.now()
    await w.idle()
    expect(performance.now() - started).toBeLessThan(250)
    expect(await w.until(() => w.state.generating === 1)).toBe(true)
    expect(w.state.finished).toBe(0)
    release()
    expect(await w.until(() => w.state.finished === 1)).toBe(true)
  })

  test("a live prompt cancels a running review without waiting for it, and the counters make it due again", async () => {
    const w = await boot({ sessions: { ses_1: { messages: talk(STYLE) } }, model: () => new Promise<string>(() => undefined) })
    for (let i = 0; i < 10; i++) await w.prompt()
    await w.idle()
    expect(await w.until(() => w.state.generating === 1)).toBe(true)
    const used = await Engine.used(w.home)
    expect(used).toBeGreaterThan(0)

    const started = performance.now()
    await w.prompt()
    expect(performance.now() - started).toBeLessThan(250)
    expect(await w.until(() => w.state.interrupted === 1)).toBe(true)
    // The tokens counted for the cancelled call went back into the day's budget.
    expect(await w.until(async () => (await Engine.used(w.home)) === 0)).toBe(true)
    expect((await Engine.reviewState(w.home)).skipped).toBe("interrupted")

    await w.idle()
    expect(await w.until(() => w.state.generating === 2)).toBe(true)
  })

  test("a review that fails leaves no candidate, gives its budget back and does not stop the next one", async () => {
    let attempts = 0
    const w = await boot({
      sessions: { ses_1: { messages: talk(STYLE) } },
      model: () => {
        if (++attempts === 1) throw new Error("provider down")
        return SKILL_ANSWER
      },
    })
    await conversation(w)
    expect(await w.until(async () => (await Engine.reviewState(w.home)).skipped === "failed")).toBe(true)
    expect(await Engine.list(w.home)).toEqual([])
    expect(await Engine.used(w.home)).toBe(0)
    await conversation(w)
    expect(await w.until(async () => (await Engine.list(w.home, "staged")).length === 1)).toBe(true)
  })
})

describe("who never triggers a review", () => {
  test("subagent, automation and maintenance sessions queue zero jobs", async () => {
    const w = await boot({
      sessions: {
        ses_child: { parentID: "ses_1", messages: talk(STYLE) },
        ses_auto: { messages: talk(STYLE) },
        ses_maintenance: { archived: true, title: "Memory maintenance", messages: talk(STYLE) },
      },
      model: () => SKILL_ANSWER,
    })
    for (let i = 0; i < 12; i++) await w.toolDone("ses_child")
    await conversation(w, "ses_child")
    for (let i = 0; i < 10; i++) await w.prompt("ses_auto", { automation: { id: "nightly" } })
    await w.idle("ses_auto")
    // An automation's marker on any one prompt keeps the session out, whatever its other prompts look like.
    for (let i = 0; i < 10; i++) await w.prompt("ses_auto")
    await w.idle("ses_auto")
    await conversation(w, "ses_maintenance")
    await w.sleep(120)
    expect(w.calls).toHaveLength(0)
    expect(await Engine.list(w.home)).toEqual([])
  })

  test("the learn tools refuse in those sessions too", async () => {
    const w = await boot({ sessions: { ses_auto: { messages: [] }, ses_child: { parentID: "ses_1" } } })
    await w.prompt("ses_auto", { automation: { id: "nightly" } })
    const input = { kind: "create", name: "x-skill", description: "d", body: "b", why: "w" }
    await expect(w.call("propose", input, "ses_auto")).rejects.toThrow("Automation sessions do not learn")
    await expect(w.call("propose", input, "ses_child")).rejects.toThrow("Subagent sessions do not learn")
  })

  test("a project in disabledDirectories and the switches stop reviews", async () => {
    const off = await boot({ config: { disabledDirectories: ["/work"] }, sessions: { ses_1: { messages: talk(STYLE) } } })
    await conversation(off)
    const manual = await boot({ config: { auto: false }, sessions: { ses_1: { messages: talk(STYLE) } } })
    await conversation(manual)
    const global = await boot({ config: { enabled: false }, sessions: { ses_1: { messages: talk(STYLE) } } })
    await conversation(global)
    await off.sleep(120)
    expect([off.calls.length, manual.calls.length, global.calls.length]).toEqual([0, 0, 0])
  })
})

describe("the daily budget", () => {
  test("a spent budget stops reviews and says so; the day's count is untouched", async () => {
    const w = await boot({ env: { MOLLY_LEARN_DAILY_TOKENS: "10" }, sessions: { ses_1: { messages: talk(STYLE) } }, model: () => SKILL_ANSWER })
    await conversation(w)
    expect(await w.until(async () => (await Engine.reviewState(w.home)).skipped === "budget")).toBe(true)
    expect(w.calls).toHaveLength(0)
    expect(await Engine.used(w.home)).toBe(0)
    const overview = (await w.window("overview", {})).value
    expect(overview.lastSkipped).toBe("budget")
  })

  test("a budget for one review lets one run and stops the next", async () => {
    const w = await boot({ env: { MOLLY_LEARN_DAILY_TOKENS: "7000" }, sessions: { ses_1: { messages: talk(STYLE) } }, model: () => '{"candidates": []}' })
    await conversation(w)
    expect(await w.until(() => w.state.finished === 1)).toBe(true)
    await conversation(w)
    expect(await w.until(async () => (await Engine.reviewState(w.home)).skipped === "budget")).toBe(true)
    expect(w.calls).toHaveLength(1)
  })
})

describe("a failing hook never fails the user's execution", () => {
  test("hooks on a session the host cannot read, or a context that dies, still resolve", async () => {
    const w = await boot({ hookFails: true, sessions: { ses_1: { messages: talk(STYLE) } } })
    // Unknown session: `ctx.session.get` fails inside the hooks.
    await expect(w.prompt("ses_missing")).resolves.toBeUndefined()
    await expect(w.idle("ses_missing")).resolves.toBeUndefined()
    // A context that dies fails the review inside its own fiber, not the hook that queued it.
    await conversation(w)
    expect(await w.until(async () => (await Engine.reviewState(w.home)).skipped === "failed")).toBe(true)
    await expect(w.idle()).resolves.toBeUndefined()
  })

  test("a broken settings file stops reviews and does not throw from the hooks", async () => {
    const w = await boot({ sessions: { ses_1: { messages: talk(STYLE) } }, seed: (home) => Bun.write(`${home.root}/config.json`, "{not json") })
    await expect(conversation(w)).resolves.toBeUndefined()
    await w.sleep(80)
    expect(w.calls).toHaveLength(0)
  })
})

void idle
