import { describe, expect, test } from "bun:test"
import type { ConnectedLine, KeyField, ProvidersView } from "../settings/providers-view"
import { initial, transition } from "./machine"
import {
  chooseMode,
  claudeStatus,
  dotState,
  hasBeenUsed,
  openRouterAnswer,
  openRouterReady,
  openRouterStatus,
  radioAfter,
  trapTarget,
  withoutOwnBlocks,
} from "./view"

const line = (input: Partial<ConnectedLine> & Pick<ConnectedLine, "id">): ConnectedLine => ({
  name: input.id,
  accounts: [],
  env: [],
  billing: undefined,
  problem: undefined,
  models: undefined,
  ...input,
})

const view = (connected: ConnectedLine[]): ProvidersView => ({ connected, available: [], unsupported: 0 })

describe("withoutOwnBlocks", () => {
  const key = { type: "key" as const, fields: [] }

  const available = [
    { id: "openrouter", name: "OpenRouter", popular: true, connect: key },
    { id: "claude-agent", name: "Claude Agent", popular: true, connect: { type: "external" as const, methodID: "login" } },
    { id: "openai", name: "OpenAI", popular: true, connect: key },
  ]

  test("drops OpenRouter and Claude Agent from the ones to connect, which have blocks of their own, and keeps the rest in order", () => {
    const result = withoutOwnBlocks({ connected: [], available, unsupported: 3 })

    expect(result.available.map((item) => item.id)).toEqual(["openai"])
    expect(result.unsupported).toBe(3)
  })

  test("leaves the connected ones alone, so a connected Claude Agent can still be disconnected", () => {
    const connected = [line({ id: "claude-agent" })]

    expect(withoutOwnBlocks({ connected, available, unsupported: 0 }).connected).toBe(connected)
  })
})

describe("the OpenRouter block", () => {
  const field: KeyField = { key: "region", title: "Region", required: true }
  const offer = (fields: readonly KeyField[]) => [{ id: "openrouter", name: "OpenRouter", popular: true, connect: { type: "key" as const, fields } }]

  test("is a key form while the server offers OpenRouter and nothing is connected", () => {
    expect(openRouterStatus({ connected: [], available: offer([]), unsupported: 0 })).toEqual({ type: "key", fields: [] })
  })

  test("is connected once the server lists it as connected, whatever else is on offer", () => {
    expect(openRouterStatus({ connected: [line({ id: "openrouter" })], available: offer([]), unsupported: 0 })).toEqual({ type: "connected" })
  })

  test("steps aside when its form needs a field the block does not draw, so Save is never stuck disabled", () => {
    expect(openRouterStatus({ connected: [], available: offer([field]), unsupported: 0 })).toEqual({ type: "unavailable" })
    expect(openRouterStatus({ connected: [], available: offer([{ ...field, default: "eu" }]), unsupported: 0 })).toEqual({
      type: "key",
      fields: [{ ...field, default: "eu" }],
    })
  })

  test("has nothing to show when the server offers no key for it", () => {
    expect(openRouterStatus(view([line({ id: "anthropic" })]))).toEqual({ type: "unavailable" })
  })

  test("a key is ready when it is not blank and every required field has a value or a default", () => {
    expect(openRouterReady([], "")).toBe(false)
    expect(openRouterReady([], "  ")).toBe(false)
    expect(openRouterReady([], "sk-or-test")).toBe(true)
    expect(openRouterReady([field], "sk-or-test")).toBe(false)
    expect(openRouterReady([{ ...field, default: "eu" }], "sk-or-test")).toBe(true)
    expect(openRouterAnswer([{ ...field, default: "eu" }])).toEqual({ region: "eu" })
    expect(openRouterAnswer([])).toEqual({})
  })
})

describe("claudeStatus", () => {
  test("Claude Agent is missing until the server lists it as connected", () => {
    expect(claudeStatus(view([]))).toEqual({ type: "missing" })
    expect(claudeStatus(view([line({ id: "anthropic" })]))).toEqual({ type: "missing" })
  })

  test("a connected Claude Agent without a problem works", () => {
    expect(claudeStatus(view([line({ id: "claude-agent" })]))).toEqual({ type: "connected" })
  })

  test("a problem of the line or of its account is passed on in the server's words", () => {
    const message = "Claude Code is not installed. Install it, then run `claude auth login`."

    expect(claudeStatus(view([line({ id: "claude-agent", problem: message })]))).toEqual({ type: "problem", message })

    const account = { id: "a", label: "Claude", method: "external" as const, inUse: true, problem: message }

    expect(claudeStatus(view([line({ id: "claude-agent", accounts: [account] })]))).toEqual({ type: "problem", message })
  })
})

describe("chooseMode", () => {
  const manual = { mode: "manual" as const, pending: undefined }

  test("an ordinary mode is chosen at once", () => {
    expect(chooseMode(manual, "plan")).toEqual({ mode: "plan", pending: undefined })
  })

  test("Bypass waits for a second press, and the mode stays what it was", () => {
    const asked = chooseMode(manual, "bypass")

    expect(asked).toEqual({ mode: "manual", pending: "bypass" })
    expect(chooseMode(asked, "bypass")).toEqual({ mode: "bypass", pending: undefined })
  })

  test("pressing another mode drops the question", () => {
    const asked = chooseMode(manual, "bypass")

    expect(chooseMode(asked, "auto")).toEqual({ mode: "auto", pending: undefined })
    expect(chooseMode(chooseMode(asked, "auto"), "bypass").pending).toBe("bypass")
  })

  test("Bypass already chosen asks nothing", () => {
    expect(chooseMode({ mode: "bypass", pending: undefined }, "bypass")).toEqual({ mode: "bypass", pending: undefined })
  })
})

describe("dotState", () => {
  test("the current step, the ones been through and the ones ahead", () => {
    const state = transition(transition(transition(initial(), { type: "next" }), { type: "next" }), { type: "back" })

    expect(dotState(state, "welcome")).toBe("visited")
    expect(dotState(state, "models")).toBe("current")
    expect(dotState(state, "folders")).toBe("visited")
    expect(dotState(state, "permissions")).toBe("ahead")
  })
})

describe("trapTarget", () => {
  test("Tab on the last control goes to the first", () => {
    expect(trapTarget(4, 3, false)).toBe(0)
    expect(trapTarget(4, 1, false)).toBeUndefined()
  })

  test("Shift+Tab on the first control, or on none, goes to the last", () => {
    expect(trapTarget(4, 0, true)).toBe(3)
    expect(trapTarget(4, -1, true)).toBe(3)
    expect(trapTarget(4, 2, true)).toBeUndefined()
  })

  test("nothing to trap with no controls", () => {
    expect(trapTarget(0, -1, false)).toBeUndefined()
  })
})

describe("radioAfter", () => {
  test("the arrows move through the group and wrap at its ends", () => {
    expect(radioAfter(0, 5, "ArrowDown")).toBe(1)
    expect(radioAfter(4, 5, "ArrowRight")).toBe(0)
    expect(radioAfter(0, 5, "ArrowUp")).toBe(4)
    expect(radioAfter(2, 5, "ArrowLeft")).toBe(1)
  })

  test("other keys are left alone", () => {
    expect(radioAfter(1, 5, "Enter")).toBeUndefined()
    expect(radioAfter(0, 0, "ArrowDown")).toBeUndefined()
  })
})

describe("hasBeenUsed", () => {
  test("a window with a folder it has worked in is an existing person's; none is a new one", () => {
    expect(hasBeenUsed({ projects: 0 })).toBe(false)
    expect(hasBeenUsed({ projects: 1 })).toBe(true)
    // the server says it has sessions: used, whatever the window has loaded yet
    expect(hasBeenUsed({ projects: 0, existing: true })).toBe(true)
    expect(hasBeenUsed({ projects: 0, existing: false })).toBe(false)
  })
})
