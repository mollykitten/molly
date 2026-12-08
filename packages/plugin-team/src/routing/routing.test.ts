import { describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync, appendFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { RoutingConfig as C } from "./config.js"
import { RoutingEscalation as E } from "./escalation.js"
import { Ledger } from "./ledger.js"
import { RoutingRules as R } from "./rules.js"
import { RoutingSpend as S } from "./spend.js"

const ref = (text: string) => C.parseRef(text)!
const parsed = (json: unknown) => C.parse(JSON.stringify(json)).value

describe("built-in spend warnings", () => {
  const windows = (spent: Partial<Record<"session" | "day" | "month", number>>) => ({
    spent: { session: 0, day: 0, month: 0, ...spent },
  })

  test("warn from the amount, never stop: a warning is not a cap", () => {
    expect(S.notices(C.DEFAULT_WARN_ABOVE, windows({ session: 4.99, day: 19 }))).toEqual([])
    const crossed = S.notices(C.DEFAULT_WARN_ABOVE, windows({ session: 5, day: 25, month: 999 }))
    expect(crossed.map((item) => item.scope)).toEqual(["session", "day"])
    expect(S.noticeText(crossed[0]!)).toBe("$5.00 spent this session")
    expect(S.noticeText(crossed[1]!)).toBe("$25 spent today")
    // Nothing is capped, so nothing stops, whatever was spent.
    const evaluation = S.evaluate(
      C.merge({}).caps,
      { ...windows({ session: 500, day: 500 }), raised: { session: 0, day: 0, month: 0 } },
      C.DEFAULT_WARN_AT,
    )
    expect(S.stoppedBy(evaluation)).toBeUndefined()
    expect(evaluation.level).toBe("ok")
  })
})

describe("config", () => {
  test("reads models, caps and escalation, and names what it could not read", () => {
    const result = C.parse(
      JSON.stringify({
        cheap: "openrouter/google/gemini-flash",
        routes: { title: "anthropic/claude-haiku-5-5", nonsense: "x/y" },
        escalation: { model: "anthropic/claude-opus-5-5", judgeFailures: 3 },
        caps: { session: 2, day: -1 },
      }),
    )
    expect(result.value.cheap).toEqual({ providerID: "openrouter", id: "google/gemini-flash" })
    expect(result.value.routes?.title?.id).toBe("claude-haiku-5-5")
    expect(result.value.caps).toEqual({ session: 2 })
    expect(result.warning).toContain("routes.nonsense")
    expect(result.warning).toContain("caps.day")
  })

  test("a file that is not settings is ignored, not half-applied", () => {
    expect(C.parse("not json").value).toEqual({})
    expect(C.parse("not json").warning).toBeDefined()
  })

  test("a project cannot raise a cap, but can lower or add one", () => {
    const global = parsed({ caps: { session: 2, day: 10 } })
    const project = parsed({ caps: { session: 50, day: 4, month: 20 } })
    expect(C.merge(global, project).caps).toEqual({ session: 2, day: 4, month: 20 })
  })

  test("a scope with no cap gets the built-in warning amount, and a scope with a cap does not", () => {
    expect(C.merge({}).warnAbove).toEqual(C.DEFAULT_WARN_ABOVE)
    expect(C.merge({}).caps).toEqual({})
    const merged = C.merge(parsed({ caps: { session: 40 } }))
    expect(merged.caps).toEqual({ session: 40 })
    expect(merged.warnAbove).toEqual({ day: C.DEFAULT_WARN_ABOVE.day })
    // A project cap counts as a cap too.
    expect(C.merge({}, parsed({ caps: { day: 3 } })).warnAbove).toEqual({ session: C.DEFAULT_WARN_ABOVE.session })
  })

  test("a project cannot set auto-escalation, the allow list or the warning level", () => {
    const global = parsed({ escalation: { model: "a/b" } })
    const project = parsed({ escalation: { auto: true }, allow: ["x/y"], warnAt: 0.1 })
    const merged = C.merge(global, project)
    expect(merged.escalation.auto).toBe(false)
    expect(merged.allow).toEqual([])
    expect(merged.warnAt).toBe(C.DEFAULT_WARN_AT)
    // the global file can
    expect(C.merge(parsed({ escalation: { model: "a/b", auto: true } })).escalation.auto).toBe(true)
  })

  test("a project can only name a model the user listed or already uses", () => {
    const global = parsed({ cheap: "p/cheap", allow: ["p/other"] })
    expect(C.merge(global, parsed({ cheap: "p/other" })).cheap?.id).toBe("other")
    expect(C.merge(global, parsed({ cheap: "evil/model" })).cheap?.id).toBe("cheap")
    expect(C.merge({}, parsed({ cheap: "evil/model" })).cheap).toBeUndefined()
  })

  test("a project can switch kinds off and make escalation rarer, never more frequent", () => {
    const global = parsed({ cheap: "p/cheap", escalation: { model: "p/big", judgeFailures: 3 } })
    const merged = C.merge(global, parsed({ off: ["title"], escalation: { judgeFailures: 1, toolFailures: 9 } }))
    expect(merged.off).toEqual(["title"])
    expect(merged.escalation.judgeFailures).toBe(3)
    expect(merged.escalation.toolFailures).toBe(9)
  })

  test("the environment sets caps for the user", () => {
    expect(C.fromEnv({ MOLLY_CAP_DAY: "7.5", MOLLY_CAP_SESSION: "abc" })).toEqual({ caps: { day: 7.5 } })
  })
})

describe("rules", () => {
  const config = C.merge(parsed({ cheap: "openrouter/cheap", routes: { compaction: "anthropic/haiku" } }))
  const current = ref("openrouter/big")

  test("the main turn is never routed", () => {
    expect(R.decide({ kind: "primary", current, config })).toEqual({ type: "none" })
  })

  test("a title, a compaction and a generate request go to the cheap model of the same provider", () => {
    const title = R.decide({ kind: "title", current, config })
    expect(title).toMatchObject({ type: "routed", kind: "title", model: { id: "cheap" } })
    expect(R.row(title)).toBe("Titled by openrouter/cheap (routing rule)")
    expect(R.decide({ kind: "generate", current, config })).toMatchObject({ type: "routed", kind: "generate" })
  })

  test("a route to another provider is reported as skipped, never applied", () => {
    const decision = R.decide({ kind: "compaction", current, config })
    expect(decision).toMatchObject({ type: "skipped", why: "different-provider" })
    expect(R.row(decision)).toContain("Not routed to anthropic/haiku")
    // Listed in the Team section only: the same skip in every session of the provider is noise in the transcript.
    expect(R.quiet(decision)).toBe(true)
    expect(R.quiet(R.decide({ kind: "title", current, config, explicit: true }))).toBe(false)
    expect(R.quiet(R.decide({ kind: "title", current, config }))).toBe(false)
  })

  describe("a route to another provider is served by the session provider's model of the same line", () => {
    const cheap = C.merge(parsed({ cheap: "claude-agent/haiku" }))
    const session = ref("subq/claude-opus-5-5")
    const listed = (id: string, extra: Partial<R.Listed> = {}): R.Listed => ({ providerID: "subq", id, ...extra })

    test("the catalog is read only for a rule of another provider", () => {
      expect(R.needsCatalog(cheap, "title", session)).toBe(true)
      expect(R.needsCatalog(cheap, "primary", session)).toBe(false)
      expect(R.needsCatalog(config, "title", current)).toBe(false)
    })

    test("the line's newest model of the session's provider", () => {
      const available = [
        listed("claude-opus-5-5"),
        listed("claude-3-haiku", { time: { released: 1 } }),
        listed("claude-haiku-5-5", { time: { released: 3 } }),
        listed("claude-sonnet-5-5"),
        { providerID: "claude-agent", id: "haiku" },
      ]
      const decision = R.decide({ kind: "title", current: session, config: cheap, available })
      expect(decision).toEqual({
        type: "routed",
        kind: "title",
        model: { providerID: "subq", id: "claude-haiku-5-5" },
        from: session,
        instead: { providerID: "claude-agent", id: "haiku" },
      })
      expect(R.row(decision)).toBe(
        "Titled by subq/claude-haiku-5-5 (routing rule, in place of claude-agent/haiku of another provider)",
      )
      expect(R.quiet(decision)).toBe(false)
    })

    test("the same model under the session's provider comes first", () => {
      const available = [listed("claude-haiku-5-5", { time: { released: 9 } }), listed("haiku")]
      expect(R.sameProvider(ref("claude-agent/haiku"), session, available)).toEqual({ providerID: "subq", id: "haiku" })
    })

    test("a word of the line, not a part of one: gemini is not a mini model", () => {
      const available = [listed("gemini-3-pro"), listed("gpt-5-mini")]
      expect(R.sameProvider(ref("openai/gpt-5-mini"), session, available)).toEqual({
        providerID: "subq",
        id: "gpt-5-mini",
      })
      expect(R.sameProvider(ref("openai/o-mini"), session, [listed("gemini-3-pro")])).toBeUndefined()
    })

    test("on a gateway, the rule model's own maker: a flash rule never lands on another maker's flash", () => {
      // The ids of a hosted gateway's catalog, released together.
      const gateway = [
        "glm-5.3-flash-abliterated",
        "deepseek-v4.1-flash-abliterated",
        "deepseek-v4.1-flash",
        "glm-5.3-flash",
      ]
      const available = gateway.map((id) => ({ providerID: "hosted", id, time: { released: 5 } }))
      const current = ref("hosted/kimi-k3.1-pro")
      // The plain model over its abliterated kin.
      expect(R.sameProvider(ref("openrouter/deepseek/deepseek-v4-flash"), current, available)).toEqual({
        providerID: "hosted",
        id: "deepseek-v4.1-flash",
      })
      expect(R.sameProvider(ref("openrouter/z-ai/glm-5.3-flash"), current, available)).toEqual({
        providerID: "hosted",
        id: "glm-5.3-flash",
      })
      expect(R.sameProvider(ref("openrouter/google/gemini-3-flash"), current, available)).toBeUndefined()
    })

    test("only an enabled chat model that is not deprecated and does not cost more than the session's", () => {
      const cost = (total: number) => [{ input: total / 2, output: total / 2 }]
      const sessionModel = listed("claude-opus-5-5", { cost: cost(30) })
      for (const bad of [
        listed("claude-haiku-5-5", { enabled: false }),
        listed("claude-haiku-5-5", { status: "deprecated" }),
        listed("claude-haiku-5-5", { type: "embedding" }),
        listed("claude-haiku-5-5", { cost: cost(31) }),
        { providerID: "other", id: "claude-haiku-5-5" },
      ])
        expect(R.sameProvider(ref("claude-agent/haiku"), session, [sessionModel, bad])).toBeUndefined()
      // A free model of a subscription is not priced at all, and stays a candidate.
      expect(
        R.sameProvider(ref("claude-agent/haiku"), session, [sessionModel, listed("claude-haiku-5-5", { cost: [] })]),
      ).toEqual({ providerID: "subq", id: "claude-haiku-5-5" })
      // As dear as the session's model is not dearer.
      expect(
        R.sameProvider(ref("claude-agent/haiku"), session, [
          sessionModel,
          listed("claude-haiku-5-5", { cost: cost(30) }),
        ]),
      ).toEqual({ providerID: "subq", id: "claude-haiku-5-5" })
    })

    test("a free session never gets a paid stand-in", () => {
      const paid = listed("claude-haiku-5-5", { cost: [{ input: 1, output: 5 }] })
      const free = listed("claude-opus-5-5", { cost: [] })
      expect(R.sameProvider(ref("claude-agent/haiku"), session, [free, paid])).toBeUndefined()
      // A session model the catalog does not list counts as free, too.
      expect(R.sameProvider(ref("claude-agent/haiku"), session, [paid])).toBeUndefined()
      expect(R.sameProvider(ref("claude-agent/haiku"), session, [free, listed("claude-haiku-5-5")])).toEqual({
        providerID: "subq",
        id: "claude-haiku-5-5",
      })
    })

    test("the pick does not depend on the catalog's order: cheaper, then newer, then the higher version", () => {
      const dear = listed("claude-haiku-5-5", { cost: [{ input: 2, output: 8 }], time: { released: 9 } })
      const low = listed("claude-3-haiku", { cost: [{ input: 1, output: 4 }], time: { released: 1 } })
      const newer = listed("claude-haiku-4-5", { cost: [{ input: 1, output: 4 }], time: { released: 5 } })
      const sameDay = [listed("claude-haiku-4-10"), listed("claude-haiku-4-9"), listed("claude-haiku-4-2")]
      const dearSession = listed("claude-opus-5-5", { cost: [{ input: 15, output: 75 }] })
      for (const catalog of [
        [dear, low, newer],
        [newer, dear, low],
        [low, newer, dear],
      ])
        expect(R.sameProvider(ref("claude-agent/haiku"), session, [dearSession, ...catalog])).toEqual({
          providerID: "subq",
          id: "claude-haiku-4-5",
        })
      for (const catalog of [sameDay, [...sameDay].reverse(), [sameDay[1]!, sameDay[2]!, sameDay[0]!]])
        expect(R.sameProvider(ref("claude-agent/haiku"), session, catalog)).toEqual({
          providerID: "subq",
          id: "claude-haiku-4-10",
        })
    })

    test("no model of the line, or a session already on it: the session's model, quietly", () => {
      const none = R.decide({
        kind: "title",
        current: session,
        config: cheap,
        available: [listed("claude-sonnet-5-5")],
      })
      expect(none).toMatchObject({ type: "skipped", why: "different-provider" })
      expect(R.quiet(none)).toBe(true)
      expect(
        R.sameProvider(ref("claude-agent/haiku"), ref("subq/claude-haiku-4-5"), [listed("claude-haiku-5-5")]),
      ).toBeUndefined()
      // A rule model that names no line is matched by its exact name only.
      expect(R.sameProvider(ref("openrouter/deepseek-v4"), session, [listed("deepseek-v4-flash")])).toBeUndefined()
    })
  })

  test("a model the user chose for the kind is not overridden", () => {
    expect(R.decide({ kind: "title", current, config, explicit: true })).toMatchObject({
      type: "skipped",
      why: "user-model",
    })
  })

  test("nothing to say when the request already uses the model, or the kind is off", () => {
    expect(R.decide({ kind: "title", current: ref("openrouter/cheap"), config })).toEqual({ type: "none" })
    const off = C.merge(parsed({ cheap: "openrouter/cheap", off: ["title"] }))
    expect(R.decide({ kind: "title", current, config: off })).toEqual({ type: "none" })
    expect(R.row({ type: "none" })).toBeUndefined()
  })
})

describe("escalation", () => {
  const config = C.merge(parsed({ escalation: { model: "anthropic/opus", judgeFailures: 2, toolFailures: 3 } }))
  const current = ref("openrouter/small")

  test("asks after N judge failures in a row, not before", () => {
    let streak = E.onJudge(E.FRESH, 1)
    expect(E.decide(streak, config, current).action).toBe("none")
    streak = E.onJudge(streak, 2)
    expect(E.decide(streak, config, current)).toMatchObject({ action: "ask", why: "judge", count: 2 })
  })

  test("asks after N failed tool calls in a row, and a success starts the count again", () => {
    let streak = E.FRESH
    for (let i = 0; i < 2; i++) streak = E.onTool(streak, false)
    streak = E.onTool(streak, true)
    streak = E.onTool(streak, false)
    expect(E.decide(streak, config, current).action).toBe("none")
    streak = E.onTool(E.onTool(streak, false), false)
    expect(E.decide(streak, config, current)).toMatchObject({ action: "ask", why: "tools" })
  })

  test("asks once per streak, and the user speaking starts a new one", () => {
    const asked = E.onOffered(E.onJudge(E.FRESH, 2))
    expect(E.decide(E.onJudge(asked, 3), config, current).action).toBe("none")
    expect(E.decide(E.onJudge(E.onUser(), 2), config, current).action).toBe("ask")
  })

  test("never without a configured model, or when the session already runs on it", () => {
    const streak = E.onJudge(E.FRESH, 5)
    expect(E.decide(streak, C.merge({}), current).action).toBe("none")
    expect(E.decide(streak, config, ref("anthropic/opus")).action).toBe("none")
  })

  test("switches without asking only when the user's own config turned auto on", () => {
    const auto = C.merge(parsed({ escalation: { model: "anthropic/opus", auto: true } }))
    expect(E.decide(E.onJudge(E.FRESH, 2), auto, current).action).toBe("switch")
    expect(E.decide(E.onJudge(E.FRESH, 2), config, current).action).toBe("ask")
  })
})

describe("spend", () => {
  const noon = new Date(2026, 11, 3, 12).getTime()

  test("level is ok, warn from 80% and stop at 100%", () => {
    const at = (spent: number) =>
      S.evaluate(
        { session: 2 },
        { spent: { session: spent, day: 0, month: 0 }, raised: { session: 0, day: 0, month: 0 } },
        0.8,
      )
    expect(at(1.5).level).toBe("ok")
    expect(at(1.6).level).toBe("warn")
    expect(at(2).level).toBe("stop")
    expect(at(2.4).level).toBe("stop")
  })

  test("raising once lifts the limit by one more cap, and the next stop comes at the new limit", () => {
    const evaluation = S.evaluate(
      { session: 2 },
      { spent: { session: 2.1, day: 0, month: 0 }, raised: { session: 1, day: 0, month: 0 } },
      0.8,
    )
    expect(evaluation.scopes[0]).toMatchObject({ limit: 4, level: "ok" })
    const again = S.evaluate(
      { session: 2 },
      { spent: { session: 4, day: 0, month: 0 }, raised: { session: 1, day: 0, month: 0 } },
      0.8,
    )
    expect(S.stoppedBy(again)?.scope).toBe("session")
  })

  test("the header shows the stopped scope, else the one closest to its limit, else the session", () => {
    const windows = (session: number, day: number) => ({
      spent: { session, day, month: 0 },
      raised: { session: 0, day: 0, month: 0 },
    })
    expect(S.evaluate({ session: 2, day: 10 }, windows(0.41, 0), 0.8).shown?.scope).toBe("session")
    expect(S.evaluate({ session: 2, day: 10 }, windows(0.1, 9), 0.8).shown?.scope).toBe("day")
    expect(S.evaluate({ session: 2, day: 10 }, windows(2, 9), 0.8).shown?.scope).toBe("session")
    expect(S.evaluate({}, windows(1, 1), 0.8).shown).toBeUndefined()
  })

  test('the header reads like "$0.41 of $2"', () => {
    expect(S.headerText({ spent: 0.41, limit: 2 })).toBe("$0.41 of $2")
    expect(S.headerText({ spent: 0.4, limit: 1.5 })).toBe("$0.40 of $1.50")
    expect(S.headerText({ spent: 12.34, limit: 100 })).toBe("$12.3 of $100")
  })

  test("days and months are the user's local calendar", () => {
    const totals = new S.Totals()
    totals.add({ t: noon, kind: "session", cost: 1, root: "r" })
    totals.add({ t: noon + 86_400_000, kind: "session", cost: 2, root: "r" })
    expect(totals.day(noon)).toBe(1)
    expect(totals.month(noon)).toBe(3)
    expect(totals.root("r")).toBe(3)
  })
})

describe("ledger", () => {
  const file = () => path.join(mkdtempSync(path.join(os.tmpdir(), "routing-ledger-")), "routing", "ledger.jsonl")

  test("a session created after the ledger started counts in full, even before the file exists", () => {
    const ledger = new Ledger(file())
    ledger.record({ session: "new", root: "new", cumulative: 1, created: Date.now() + 1 })
    expect(ledger.totals.root("new")).toBe(1)
  })

  test("counts the growth of a session, and a subagent under the same root", () => {
    const ledger = new Ledger(file())
    ledger.record({ session: "root", root: "root", cumulative: 0.3, created: Date.now() + 1 })
    ledger.record({ session: "child", root: "root", cumulative: 0.5, created: Date.now() + 1 })
    ledger.record({ session: "root", root: "root", cumulative: 0.7, created: Date.now() + 1 })
    expect(ledger.totals.root("root")).toBeCloseTo(1.2)
    expect(ledger.totals.day(Date.now())).toBeCloseTo(1.2)
  })

  test("a session that began before the ledger only sets its baseline", () => {
    const ledger = new Ledger(file())
    ledger.record({ session: "old", root: "old", cumulative: 5, created: Date.now() - 86_400_000 })
    expect(ledger.totals.root("old")).toBe(0)
    ledger.record({ session: "old", root: "old", cumulative: 5.25, created: Date.now() - 86_400_000 })
    expect(ledger.totals.root("old")).toBeCloseTo(0.25)
  })

  test("background calls count toward the day and month but to no session", () => {
    const ledger = new Ledger(file())
    ledger.append({ kind: "background", cost: 0.04, model: "p/judge" })
    expect(ledger.totals.day(Date.now())).toBeCloseTo(0.04)
    expect(ledger.totals.backgroundDay(Date.now())).toBeCloseTo(0.04)
  })

  test("a second reader sees what another writer appended, and a restart does not count twice", () => {
    const path1 = file()
    const a = new Ledger(path1)
    a.record({ session: "s", root: "s", cumulative: 1, created: Date.now() + 1 })
    const b = new Ledger(path1)
    b.refresh()
    expect(b.totals.root("s")).toBe(1)
    // b has now seen "s" at 1, so a later record of the same cumulative adds nothing
    b.record({ session: "s", root: "s", cumulative: 1, created: Date.now() + 1 })
    expect(b.totals.root("s")).toBe(1)
    a.append({ kind: "background", cost: 0.5 })
    b.refresh()
    expect(b.totals.day(Date.now())).toBeCloseTo(1.5)
  })

  test("a torn or foreign line does not take the ledger down", () => {
    const path1 = file()
    const ledger = new Ledger(path1)
    ledger.append({ kind: "background", cost: 1 })
    appendFileSync(path1, "{not json\n[1,2]\n")
    writeFileSync(path1 + ".other", "x")
    const other = new Ledger(path1)
    other.refresh()
    expect(other.totals.day(Date.now())).toBe(1)
  })
})
