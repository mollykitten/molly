import { describe, expect, test } from "bun:test"
import type { Endpoint } from "@opencode/client/service"
import { serviceRequirement } from "./cli-version"
import { DISPOSED_MESSAGE, ensureService } from "./ensure-service"
import type { Incumbent } from "./takeover"
import { createHold, type Hold } from "./takeover-hold"

const FP = "+brand-molly.disable-free-models-1"

const endpoint: Endpoint = { url: "http://127.0.0.1:1", auth: { type: "basic", username: "opencode", password: "p" } }

const release = serviceRequirement({
  channel: "prod",
  isolated: false,
  mode: "initial",
  version: "0.4.1",
  env: { OPENCODE_BRAND: "molly", OPENCODE_DISABLE_FREE_MODELS: "1" },
})

const busy = (active = 1): Incumbent => ({ kind: "busy", running: "0.4.0" + FP, active })

const idle: Incumbent = { kind: "idle", running: "0.4.0" + FP }

/** `inspect` that plays the given answers in order and repeats the last. */
function script(answers: Incumbent[]) {
  const asked: { meets: boolean }[] = []

  return {
    asked,
    inspect: async (options: { meets: (registered: string | undefined) => boolean }) => {
      asked.push({ meets: options.meets("0.4.1" + FP) })

      return answers.length > 1 ? answers.shift()! : answers[0]!
    },
  }
}

function setup() {
  const changes: Hold[] = []
  const hold = createHold((next) => changes.push(next))

  return { changes, hold }
}

describe("ensureService", () => {
  test("a service that is gone or current starts without a hold or a second look", async () => {
    const { changes, hold } = setup()
    const fake = script([{ kind: "none" }])
    let replaced = 0

    const result = await ensureService({
      requirement: release,
      file: "service.json",
      hold,
      signal: new AbortController().signal,
      pollMs: 5,
      inspect: fake.inspect,
      run: async (guard) => (await guard.beforeReplace(), replaced++, endpoint),
    })

    expect(result).toBe(endpoint)
    expect(replaced).toBe(1)
    expect(changes).toEqual([])
  })

  test("a busy service holds the replacement until it is idle, then runs once", async () => {
    const { changes, hold } = setup()
    const fake = script([busy(2), busy(1), idle])
    let runs = 0
    let idleNoted = 0

    await ensureService({
      requirement: release,
      file: "service.json",
      hold,
      signal: new AbortController().signal,
      pollMs: 5,
      inspect: fake.inspect,
      onIdle: () => idleNoted++,
      run: async (guard) => {
        runs++
        await guard.beforeReplace()

        return endpoint
      },
    })

    expect(runs).toBe(1)
    expect(idleNoted).toBe(1)
    expect(changes.map((change) => (change.held ? change.active : "released"))).toEqual([2, 1, "released"])
  })

  test("a turn that starts after the wait is caught by the look right before the stop, and the hold returns", async () => {
    const { changes, hold } = setup()
    // The first look says idle; by the time the client is about to stop the service a turn is running; then it ends.
    const fake = script([idle, busy(1), busy(1), idle])
    let stopped = 0
    let runs = 0

    await ensureService({
      requirement: release,
      file: "service.json",
      hold,
      signal: new AbortController().signal,
      pollMs: 5,
      inspect: fake.inspect,
      run: async (guard) => {
        runs++
        await guard.beforeReplace()
        stopped++

        return endpoint
      },
    })

    // Run twice: the first was refused at the guard and never stopped anything.
    expect(runs).toBe(2)
    expect(stopped).toBe(1)
    expect(changes.some((change) => change.held)).toBe(true)
    // The look before the stop asks about idleness only: a version that "meets" must not let a busy service be stopped.
    expect(fake.asked.some((look) => look.meets === false)).toBe(true)
  })

  test("a service that cannot say is held like a busy one, and the user's restart goes through without another look", async () => {
    const { changes, hold } = setup()
    const fake = script([{ kind: "unknown", running: "0.4.0" }])
    let guarded = 0

    const done = ensureService({
      requirement: release,
      file: "service.json",
      hold,
      signal: new AbortController().signal,
      pollMs: 10_000,
      inspect: fake.inspect,
      run: async (guard) => {
        await guard.beforeReplace()
        guarded++

        return endpoint
      },
    })

    await Bun.sleep(20)
    expect(changes.at(-1)).toMatchObject({ held: true, reason: "unknown", active: null })
    expect(hold.requestRestart()).toBe(true)
    expect(await done).toBe(endpoint)
    // One look to wait on; the guard did not look again, because the user chose.
    expect(fake.asked.length).toBe(1)
    expect(guarded).toBe(1)
  })

  test("a service the first look calls current but the client then replaces is held, not spun on", async () => {
    const { changes, hold } = setup()
    const asked: boolean[] = []
    let runs = 0

    const done = ensureService({
      requirement: release,
      file: "service.json",
      hold,
      signal: new AbortController().signal,
      pollMs: 10_000,
      // It meets the requirement, but says nothing when asked whether it is idle (a failed start, say).
      inspect: async (options) => {
        const meets = options.meets("0.4.1" + FP)

        asked.push(meets)

        return meets ? { kind: "current" } : { kind: "unknown", running: "0.4.1" + FP }
      },
      run: async (guard) => {
        runs++
        await guard.beforeReplace()

        return endpoint
      },
    })

    await Bun.sleep(30)
    // One pass through the guard, then a single strict look that holds; no spinning.
    expect(runs).toBe(1)
    expect(asked).toEqual([true, false, false])
    // It is not "older": the notice must not say the app was updated.
    expect(changes.at(-1)).toMatchObject({ held: true, reason: "unknown", differs: "current" })
    expect(hold.requestRestart()).toBe(true)
    expect(await done).toBe(endpoint)
    expect(runs).toBe(2)
  })

  test("the hold says when only the privacy settings differ", async () => {
    const { changes, hold } = setup()
    const fake = script([{ kind: "busy", running: "0.4.1", active: 1 }, idle])

    await ensureService({
      requirement: release,
      file: "service.json",
      hold,
      signal: new AbortController().signal,
      pollMs: 5,
      inspect: fake.inspect,
      run: async (guard) => (await guard.beforeReplace(), endpoint),
    })

    expect(changes[0]).toMatchObject({ held: true, differs: "settings" })
  })

  test("a quit during the first look leaves the service alone and nothing runs", async () => {
    const { hold } = setup()
    const quit = new AbortController()
    let settle: (incumbent: Incumbent) => void = () => undefined
    let runs = 0

    const done = ensureService({
      requirement: release,
      file: "service.json",
      hold,
      signal: quit.signal,
      pollMs: 10_000,
      inspect: () => new Promise<Incumbent>((resolve) => (settle = resolve)),
      run: async () => (runs++, endpoint),
    })

    await Bun.sleep(10)
    // The service has not answered yet: it may be busy, so the quit path must treat it as unknown.
    expect(hold.state().held).toBe(false)
    expect(hold.examining()).toBe(true)
    quit.abort()
    settle(busy())
    await expect(done).rejects.toThrow(DISPOSED_MESSAGE)
    expect(runs).toBe(0)
    expect(hold.examining()).toBe(false)
  })

  test("a superseded attempt stops waiting and replaces nothing", async () => {
    const { hold } = setup()
    const attempt = new AbortController()
    let runs = 0

    const done = ensureService({
      requirement: release,
      file: "service.json",
      hold,
      signal: attempt.signal,
      pollMs: 10_000,
      inspect: async () => busy(),
      run: async () => (runs++, endpoint),
    })

    await Bun.sleep(10)
    attempt.abort()
    await expect(done).rejects.toThrow(DISPOSED_MESSAGE)
    expect(runs).toBe(0)
    expect(hold.state().held).toBe(false)
  })

  test("the guard refuses to stop anything once the attempt was superseded", async () => {
    const { hold } = setup()
    const attempt = new AbortController()
    const fake = script([idle])
    let stopped = 0

    await expect(
      ensureService({
        requirement: release,
        file: "service.json",
        hold,
        signal: attempt.signal,
        pollMs: 5,
        inspect: fake.inspect,
        run: async (guard) => {
          attempt.abort()
          await guard.beforeReplace()
          stopped++

          return endpoint
        },
      }),
    ).rejects.toThrow(DISPOSED_MESSAGE)

    expect(stopped).toBe(0)
  })

  test("a reused development server has no requirement and is never looked at", async () => {
    const { hold } = setup()
    const fake = script([busy()])

    const result = await ensureService({
      requirement: undefined,
      file: "service.json",
      hold,
      signal: new AbortController().signal,
      pollMs: 5,
      inspect: fake.inspect,
      run: async (guard) => (await guard.beforeReplace(), endpoint),
    })

    expect(result).toBe(endpoint)
    expect(fake.asked).toEqual([])
  })

  test("an error from the client other than the guard's is passed on", async () => {
    const { hold } = setup()
    const fake = script([{ kind: "none" }])

    await expect(
      ensureService({
        requirement: release,
        file: "service.json",
        hold,
        signal: new AbortController().signal,
        pollMs: 5,
        inspect: fake.inspect,
        run: async () => {
          throw new Error("Background service failed to start")
        },
      }),
    ).rejects.toThrow("failed to start")
  })
})
