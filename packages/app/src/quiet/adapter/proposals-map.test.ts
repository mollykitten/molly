import { describe, expect, test } from "bun:test"
import type { Subsessions } from "@opencode/plugin-team/sessions/rpc"
import { briefLine, proposalCards, quietProposal, reconcile, type Phase } from "./proposals-map"

const proposal = (id: string, patch: Partial<Subsessions.Proposal> = {}): Subsessions.Proposal => ({
  id,
  parentID: "ses_parent",
  title: `Task ${id}`,
  name: `task-${id}`,
  prompt: "Move the retry policy into updater.ts.\nThen cover both paths.",
  worktree: true,
  context: "fresh",
  model: null,
  created: 1,
  expires: 999,
  ...patch,
})

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key}:${Object.values(params).join(",")}` : key

describe("briefLine", () => {
  test("is the first line that says something, without a heading mark", () => {
    expect(briefLine("\n\n## Goal\nsecond")).toBe("Goal")
    expect(briefLine("  one line  ")).toBe("one line")
    expect(briefLine("")).toBe("")
  })

  test("cuts a long first line with an ellipsis", () => {
    const line = briefLine("x".repeat(500))

    expect(line).toHaveLength(240)
    expect(line.endsWith("…")).toBe(true)
  })
})

describe("proposalCards", () => {
  test("lists the oldest first, ties broken by id", () => {
    const cards = proposalCards([proposal("b", { created: 2 }), proposal("c", { created: 1 }), proposal("a", { created: 2 })], {})

    expect(cards.map((card) => card.proposal.id)).toEqual(["c", "a", "b"])
    expect(cards.every((card) => card.state === "idle")).toBe(true)
  })

  test("marks a card whose start is running, leaves out one the user answered, keeps the error of a failed one", () => {
    const phases = {
      a: { state: "starting" },
      b: { state: "gone" },
      c: { state: "failed", message: "No git repository." },
      d: { state: "failed", message: "  " },
    } satisfies Record<string, Phase>

    const cards = proposalCards([proposal("a"), proposal("b"), proposal("c"), proposal("d")], phases, "Request failed")

    expect(cards.map((card) => [card.proposal.id, card.state, card.error])).toEqual([
      ["a", "starting", undefined],
      ["c", "failed", "No git repository."],
      ["d", "failed", "Request failed"],
    ])
  })
})

describe("reconcile", () => {
  test("is what the plugin lists, plus a card still being answered that it no longer lists", () => {
    const previous = [proposal("a"), proposal("b"), proposal("c"), proposal("d")]
    const next = [proposal("d"), proposal("e")]

    const phases = { a: { state: "starting" }, b: { state: "failed", message: "x" }, c: { state: "gone" } } satisfies Record<string, Phase>

    // The plugin takes a proposal when a start begins, so a failed start is not in its list; its card stays for the error.
    expect(reconcile(previous, next, phases).map((item) => item.id)).toEqual(["d", "e", "a", "b"])
  })

  test("takes the plugin's copy of a card it still lists", () => {
    const next = [proposal("a", { title: "New title" })]

    expect(reconcile([proposal("a", { title: "Old" })], next, { a: { state: "starting" } })).toEqual(next)
  })
})

describe("quietProposal", () => {
  const actions = () => {
    const calls: string[] = []

    return { calls, start: (id: string) => calls.push(`start ${id}`), dismiss: (id: string) => calls.push(`dismiss ${id}`) }
  }

  test("names the task, shows the first line of the brief and all of it on hover, and says how it would run", () => {
    const model = quietProposal({ card: proposalCards([proposal("a")], {})[0]!, t })

    expect(model.name).toBe("Task a")
    expect(model.brief).toBe("Move the retry policy into updater.ts.")
    expect(model.briefFull).toBe("Move the retry policy into updater.ts.\nThen cover both paths.")
    expect(model.params).toBe("quiet.subsessions.proposal.worktree")
    expect(model.state).toBe("idle")
    expect(model.error).toBeUndefined()
  })

  test("a shared folder and a fork are both on the parameter line, and the model is the header's meta", () => {
    const model = quietProposal({
      card: proposalCards([proposal("a", { worktree: false, context: "fork", model: "anthropic/sonnet" })], {})[0]!,
      t,
    })

    expect(model.params).toBe("quiet.subsessions.proposal.shared · quiet.subsessions.proposal.fork")
    expect(model.meta).toBe("anthropic/sonnet")
  })

  test("Start it and Not now answer for this card", () => {
    const { calls, start, dismiss } = actions()
    const model = quietProposal({ card: proposalCards([proposal("a")], {})[0]!, t, start, dismiss })

    expect(model.start.label).toBe("quiet.subsessions.proposal.start")
    expect(model.dismiss.label).toBe("quiet.subsessions.proposal.dismiss")
    model.start.onSelect?.()
    model.dismiss.onSelect?.()
    expect(calls).toEqual(["start a", "dismiss a"])
  })

  test("a failed card says why", () => {
    const model = quietProposal({
      card: proposalCards([proposal("a")], { a: { state: "failed", message: "No git repository." } })[0]!,
      t,
    })

    expect(model.state).toBe("failed")
    expect(model.error).toBe("quiet.subsessions.proposal.failed:No git repository.")
  })
})
