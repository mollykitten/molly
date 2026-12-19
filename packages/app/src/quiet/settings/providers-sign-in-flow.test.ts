import { describe, expect, test } from "bun:test"
import type { IntegrationInfo } from "@opencode/client/promise"
import type { ProviderConnectEvent, ProviderConnectState } from "@/providers/connect/machine"
import { createSignInFlow, type SignInEffect } from "./providers-sign-in-flow"

const integration: IntegrationInfo = {
  id: "openai",
  name: "OpenAI",
  connections: [],
  methods: [
    { type: "key" },
    { id: "chatgpt-token-sharing", type: "oauth", label: "Sign in with ChatGPT" },
    { id: "chatgpt-headless", type: "oauth", label: "Device code" },
  ],
}

const authorization = {
  attemptID: "att_1",
  url: "https://auth.example/authorize",
  instructions: "",
  mode: "auto",
  time: { created: 0, expires: 1 },
} as const

function start(methodID = "chatgpt-token-sharing") {
  const effects: SignInEffect[] = []
  const completed: string[] = []
  const states: ProviderConnectState[] = []
  let answer: (event: ProviderConnectEvent) => void = () => {}

  const flow = createSignInFlow({
    integration,
    methodID,
    run: (effect, result) => {
      effects.push(effect)
      answer = result
    },
    onChange: (state) => states.push(state),
    onComplete: (method) => completed.push(method.type === "oauth" ? method.id : method.type),
  })

  if (!flow) throw new Error(`No flow for ${methodID}`)

  return {
    flow,
    effects,
    completed,
    answer: (event: ProviderConnectEvent) => answer(event),
    status: () => states.at(-1)?.status,
    kinds: () => effects.map((effect) => effect.type),
  }
}

describe("createSignInFlow", () => {
  test("makes no flow, and asks nothing of the server, for a method the integration does not have", () => {
    const effects: SignInEffect[] = []
    const states: ProviderConnectState[] = []

    const flow = createSignInFlow({
      integration,
      methodID: "gone",
      run: (effect) => effects.push(effect),
      onChange: (state) => states.push(state),
      onComplete: () => {},
    })

    expect(flow).toBeUndefined()
    expect(effects).toEqual([])
    expect(states).toEqual([])
  })

  test("starts the picked method, whatever its place among the others", () => {
    const run = start("chatgpt-headless")

    expect(run.effects).toMatchObject([{ type: "start", method: { id: "chatgpt-headless" } }])
    expect(run.status()).toBe("starting")
  })

  test("opens the browser, waits, and completes once the server and the catalogs say so", () => {
    const run = start()

    run.answer({ type: "oauth.started", attempt: 1, authorization })
    expect(run.kinds()).toEqual(["start", "open.browser", "poll"])
    expect(run.status()).toBe("waiting")

    run.answer({ type: "polled", attempt: 1, outcome: { status: "complete" } })
    expect(run.kinds().at(-1)).toBe("refresh")
    expect(run.completed).toEqual([])

    run.answer({ type: "refresh.succeeded", attempt: 2 })
    expect(run.completed).toEqual(["chatgpt-token-sharing"])
  })

  test("cancelling while waiting stops the polling and closes the server's attempt", () => {
    const run = start()
    run.answer({ type: "oauth.started", attempt: 1, authorization })

    run.flow.cancel()

    expect(run.kinds().slice(-2)).toEqual(["poll.stop", "cancel"])
    expect(run.effects.at(-1)).toMatchObject({ type: "cancel", target: "oauth", attemptID: "att_1" })
    expect(run.status()).toBe("disposed")
  })

  test("an attempt the server opens after the cancel is closed again", () => {
    const run = start()
    run.flow.cancel()

    run.answer({ type: "oauth.started", attempt: 1, authorization })

    expect(run.effects.at(-1)).toMatchObject({ type: "cancel", attemptID: "att_1" })
    expect(run.kinds()).not.toContain("open.browser")
    expect(run.completed).toEqual([])
  })
})
