import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { activeCount, inspectIncumbent, loopbackOrigin, takeoverAction, waitForIdleIncumbent, type Incumbent } from "./takeover"
import { createHold, type Hold } from "./takeover-hold"

const REQUIRED = "0.4.1+brand-molly"

const RUNNING = "0.4.0+brand-molly"

const meetsRequired = (registered: string | undefined) => registered === REQUIRED

const differs = () => "version" as const

type Fake = { readonly url: string; readonly requests: { path: string; authorization: string | null }[]; stop(): void }

const stops: (() => void)[] = []

const dirs: string[] = []

afterEach(() => {
  stops.splice(0).forEach((stop) => stop())
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
})

/** A service of an older version: `/api/info` reports `pid`, `/api/session/active` answers with `active`. */
function fakeService(input: {
  pid?: number
  /** What `/api/info` does: a status other than 200, or `hang` (never answers). */
  info?: number | "hang"
  active: () => { status: number; body: unknown } | "hang"
}): Fake {
  const requests: Fake["requests"] = []

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const path = new URL(request.url).pathname

      requests.push({ path, authorization: request.headers.get("authorization") })

      if (path === "/api/info") {
        if (input.info === "hang") return new Promise<Response>(() => undefined)

        return Response.json({ version: "0.4.0", pid: input.pid ?? process.pid }, { status: input.info ?? 200 })
      }

      if (path === "/api/session/active") {
        const answer = input.active()

        if (answer === "hang") return new Promise<Response>(() => undefined)

        return Response.json(answer.body, { status: answer.status })
      }

      return new Response("not found", { status: 404 })
    },
  })

  const stop = () => void server.stop(true)

  stops.push(stop)

  return { url: `http://127.0.0.1:${server.port}`, requests, stop }
}

type Entry = { url: string; pid: number; version: string; password?: string }

function rawRegistration(text: string) {
  const dir = mkdtempSync(join(tmpdir(), "molly-takeover-"))
  const file = join(dir, "service.json")

  dirs.push(dir)
  writeFileSync(file, text)

  return file
}

const registration = (entry: Entry) => rawRegistration(JSON.stringify(entry))

const registered = (fake: Fake, extra: Partial<Entry> = {}) =>
  registration({ url: fake.url, pid: process.pid, version: RUNNING, password: "secret", ...extra })

const idle = () => ({ status: 200, body: { data: {} } })

const busy = () => ({ status: 200, body: { data: { ses_1: { type: "running" }, ses_2: { type: "running" } } } })

describe("inspectIncumbent", () => {
  test("a missing, unreadable or malformed registration is for ensure to handle", async () => {
    const dir = mkdtempSync(join(tmpdir(), "molly-takeover-"))

    dirs.push(dir)

    for (const file of [join(dir, "nothing.json"), rawRegistration("not json"), rawRegistration('{"url":"http://x"}')])
      expect(await inspectIncumbent({ file, meets: meetsRequired })).toEqual({ kind: "none" })
  })

  test("the required version is current and nobody is asked anything", async () => {
    const fake = fakeService({ active: busy })
    const file = registered(fake, { version: REQUIRED })

    expect(await inspectIncumbent({ file, meets: meetsRequired })).toEqual({ kind: "current" })
    expect(fake.requests).toEqual([])
  })

  test("another version with nothing running is idle", async () => {
    const fake = fakeService({ active: idle })

    expect(await inspectIncumbent({ file: registered(fake), meets: meetsRequired })).toEqual({
      kind: "idle",
      running: RUNNING,
    })
  })

  test("another version running turns is busy, with how many", async () => {
    const fake = fakeService({ active: busy })

    expect(await inspectIncumbent({ file: registered(fake), meets: meetsRequired })).toEqual({
      kind: "busy",
      running: RUNNING,
      active: 2,
    })
  })

  test("only the info and the active sessions are read, with the registered password", async () => {
    const fake = fakeService({ active: busy })

    await inspectIncumbent({ file: registered(fake), meets: meetsRequired })

    expect(fake.requests.map((request) => request.path)).toEqual(["/api/info", "/api/session/active"])
    expect(new Set(fake.requests.map((request) => request.authorization))).toEqual(
      new Set(["Basic " + Buffer.from("opencode:secret").toString("base64")]),
    )
  })

  test("a service that cannot say what it is doing is unknown, never idle", async () => {
    for (const answer of [
      { status: 404, body: { message: "no such route" } },
      { status: 500, body: {} },
      { status: 200, body: { sessions: [] } },
      { status: 200, body: { data: [] } },
    ]) {
      const fake = fakeService({ active: () => answer })

      expect(await inspectIncumbent({ file: registered(fake), meets: meetsRequired })).toEqual({
        kind: "unknown",
        running: RUNNING,
      })
    }
  })

  test("a registration without a version is another version, and is looked at the same way", async () => {
    const fake = fakeService({ active: busy })
    const file = registration({ url: fake.url, pid: process.pid, password: "secret" })

    expect(await inspectIncumbent({ file, meets: meetsRequired })).toEqual({
      kind: "busy",
      running: undefined,
      active: 2,
    })
  })

  test("an error from the health route is unknown, not gone", async () => {
    for (const status of [404, 500, 503]) {
      const fake = fakeService({ info: status, active: busy })

      expect(await inspectIncumbent({ file: registered(fake), meets: meetsRequired })).toEqual({
        kind: "unknown",
        running: RUNNING,
      })
      expect(fake.requests.map((request) => request.path)).toEqual(["/api/info"])
    }
  })

  test("a live process that stays silent is unknown, because it may be running a turn", async () => {
    const quietInfo = fakeService({ info: "hang", active: busy })
    const quietActive = fakeService({ active: () => "hang" })

    for (const fake of [quietInfo, quietActive])
      expect(await inspectIncumbent({ file: registered(fake), meets: meetsRequired, timeoutMs: 200 })).toEqual({
        kind: "unknown",
        running: RUNNING,
      })

    const gone = fakeService({ active: busy })
    const file = registered(gone)

    gone.stop()
    expect(await inspectIncumbent({ file, meets: meetsRequired, timeoutMs: 200 })).toEqual({
      kind: "unknown",
      running: RUNNING,
    })
  })

  test("an owner process that is gone, or another process on its port, is for ensure to handle", async () => {
    const gone = fakeService({ active: busy })
    const file = registered(gone)

    gone.stop()
    expect(await inspectIncumbent({ file, meets: meetsRequired, timeoutMs: 200, alive: () => false })).toEqual({
      kind: "none",
    })

    const other = fakeService({ pid: process.pid + 1, active: busy })

    expect(await inspectIncumbent({ file: registered(other), meets: meetsRequired })).toEqual({ kind: "none" })
    expect(other.requests.map((request) => request.path)).toEqual(["/api/info"])
  })
})

describe("takeoverAction", () => {
  test("only a service known to be idle, gone or current is replaced without waiting", () => {
    const cases: [Incumbent, "proceed" | "hold"][] = [
      [{ kind: "none" }, "proceed"],
      [{ kind: "current" }, "proceed"],
      [{ kind: "idle", running: RUNNING }, "proceed"],
      [{ kind: "busy", running: RUNNING, active: 1 }, "hold"],
      [{ kind: "unknown", running: RUNNING }, "hold"],
    ]

    cases.forEach(([incumbent, action]) => expect(takeoverAction(incumbent)).toBe(action))
  })
})

describe("activeCount", () => {
  test("counts the sessions of a 200 answer and nothing else", () => {
    expect(activeCount(200, '{"data":{}}')).toBe(0)
    expect(activeCount(200, '{"data":{"a":{},"b":{}}}')).toBe(2)
    expect(activeCount(404, '{"data":{}}')).toBeUndefined()
    expect(activeCount(200, "")).toBeUndefined()
    expect(activeCount(200, '{"data":null}')).toBeUndefined()
  })
})

/** A `fetch` that hands every request to `handler`. */
function fetchSpy(handler: (url: string | URL | Request, init?: RequestInit) => Response) {
  // SAFETY: `inspectIncumbent` only calls `fetch(url, init)` and reads the response's status and text; it uses nothing else of `typeof fetch`.
  return (async (url: string | URL | Request, init?: RequestInit) => handler(url, init)) as typeof fetch
}

describe("the password goes to this machine only", () => {
  test.each([
    ["http://127.0.0.1:3084", "http://127.0.0.1:3084"],
    ["http://localhost:3084", "http://localhost:3084"],
    ["http://[::1]:3084", "http://[::1]:3084"],
    // The isolated server registers the address it listens on, which is this machine.
    ["http://0.0.0.0:3084", "http://127.0.0.1:3084"],
    ["http://example.com:3084", undefined],
    ["http://10.0.0.5:3084", undefined],
    ["http://127.0.0.1.example.com:3084", undefined],
    ["not a url", undefined],
    // A scheme without an origin would make `new URL(path, "null")` throw.
    ["x://localhost:3084", undefined],
    ["file://localhost/etc", undefined],
  ])("loopbackOrigin(%s) -> %s", (url, expected) => {
    expect(loopbackOrigin(url)).toBe(expected)
  })

  test("a registration that points elsewhere gets no request and no password; a live process there is unknown", async () => {
    const requests: string[] = []

    const spy = fetchSpy((url) => {
      requests.push(String(url))

      return new Response("{}")
    })

    const file = registration({ url: "http://example.com:3084", pid: process.pid, version: RUNNING, password: "secret" })

    expect(await inspectIncumbent({ file, meets: meetsRequired, fetch: spy })).toEqual({ kind: "unknown", running: RUNNING })
    expect(
      await inspectIncumbent({ file, meets: meetsRequired, fetch: spy, alive: () => false }),
    ).toEqual({ kind: "none" })
    expect(requests).toEqual([])
  })

  test("a redirect is an error, so the password does not follow it", async () => {
    let init: RequestInit | undefined

    const spy = fetchSpy((_url, options) => {
      init = options

      return new Response("{}")
    })

    await inspectIncumbent({
      file: registration({ url: "http://127.0.0.1:1", pid: process.pid, version: RUNNING, password: "secret" }),
      meets: meetsRequired,
      fetch: spy,
    })

    expect(init?.redirect).toBe("error")
  })
})

describe("waitForIdleIncumbent", () => {
  const holdLog = () => {
    const changes: Hold[] = []

    return { changes, hold: createHold((next) => changes.push(next)) }
  }

  test("an idle service is replaced at once, with no hold shown", async () => {
    const { changes, hold } = holdLog()

    const result = await waitForIdleIncumbent({
      inspect: async () => ({ kind: "idle", running: RUNNING }),
      hold,
      pollMs: 5,
      differs,
    })

    expect(result).toEqual({ outcome: "ready", waited: false })
    expect(changes).toEqual([])
  })

  test("a busy service is waited for until it goes idle, then replaced", async () => {
    const { changes, hold } = holdLog()

    const seen: Incumbent[] = [
      { kind: "busy", running: RUNNING, active: 2 },
      { kind: "busy", running: RUNNING, active: 1 },
      { kind: "idle", running: RUNNING },
    ]

    let waiting = 0

    const result = await waitForIdleIncumbent({
      inspect: async () => seen.shift()!,
      hold,
      pollMs: 5,
      differs,
      onWaiting: () => waiting++,
    })

    expect(result).toEqual({ outcome: "ready", waited: true })
    expect(waiting).toBe(1)
    expect(changes).toEqual([{ held: true, active: 2, reason: "busy", differs: "version" }, { held: true, active: 1, reason: "busy", differs: "version" }, { held: false }])
  })

  test("a service that cannot say stays held, asked as unknown, until the user restarts it", async () => {
    const { changes, hold } = holdLog()
    let inspected = 0

    const done = waitForIdleIncumbent({
      inspect: async () => {
        inspected++

        return { kind: "unknown", running: RUNNING }
      },
      hold,
      pollMs: 10_000,
      differs,
    })

    await Bun.sleep(20)
    expect(hold.state()).toEqual({ held: true, active: null, reason: "unknown", differs: "version" })
    expect(hold.requestRestart()).toBe(true)
    expect(await done).toEqual({ outcome: "restarted", waited: true })
    expect(inspected).toBe(1)
    expect(changes.at(-1)).toEqual({ held: false })
  })

  test("a restart asked for when nothing is held does nothing", () => {
    expect(holdLog().hold.requestRestart()).toBe(false)
  })

  test("the hold is released even when looking at the service throws", async () => {
    const { changes, hold } = holdLog()
    const seen = [{ kind: "busy", running: RUNNING, active: 1 } satisfies Incumbent]

    const result = waitForIdleIncumbent({
      inspect: async () => {
        const next = seen.shift()

        if (!next) throw new Error("boom")

        return next
      },
      hold,
      pollMs: 1,
      differs,
    })

    await expect(result).rejects.toThrow("boom")
    expect(changes.at(-1)).toEqual({ held: false })
  })

  test("one failed look at a service that was busy does not release it", async () => {
    const { changes, hold } = holdLog()

    const seen: Incumbent[] = [
      { kind: "busy", running: RUNNING, active: 1 },
      { kind: "unknown", running: RUNNING },
      { kind: "busy", running: RUNNING, active: 1 },
      { kind: "idle", running: RUNNING },
    ]

    let looked = 0

    const result = await waitForIdleIncumbent({
      inspect: async () => {
        looked++

        return seen.shift()!
      },
      hold,
      pollMs: 1,
      differs,
    })

    expect(result).toEqual({ outcome: "ready", waited: true })
    expect(looked).toBe(4)
    expect(changes.filter((change) => !change.held)).toHaveLength(1)
  })

  test("a click while the service is being looked at is not lost", async () => {
    const { hold } = holdLog()
    let looks = 0
    let open: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (open = resolve))

    const done = waitForIdleIncumbent({
      inspect: async () => {
        looks++

        if (looks === 2) await gate

        return { kind: "busy", running: RUNNING, active: 1 }
      },
      hold,
      pollMs: 1,
      differs,
    })

    while (looks < 2) await Bun.sleep(1)

    expect(hold.requestRestart()).toBe(true)
    open()
    expect(await done).toEqual({ outcome: "restarted", waited: true })
  })

  test("quitting gives up the wait and releases the hold, and nothing is replaced", async () => {
    const { changes, hold } = holdLog()
    const quit = new AbortController()

    const done = waitForIdleIncumbent({
      inspect: async () => ({ kind: "busy", running: RUNNING, active: 1 }),
      hold,
      pollMs: 10_000,
      differs,
      signal: quit.signal,
    })

    await Bun.sleep(20)
    quit.abort()
    expect(await done).toEqual({ outcome: "aborted", waited: true })
    expect(changes.at(-1)).toEqual({ held: false })
  })

  test("a restart that nobody took is dropped with the hold", async () => {
    const { hold } = holdLog()

    hold.hold({ active: 1, reason: "busy", differs: "version" })
    expect(hold.requestRestart()).toBe(true)
    hold.release()
    hold.hold({ active: 1, reason: "busy", differs: "version" })
    expect(await hold.wait(5)).toBe("timeout")
  })

  test("a superseded look does not clear the hold a newer one put up", () => {
    const { changes, hold } = holdLog()
    const older = Symbol("older")
    const newer = Symbol("newer")
    const shown = { active: 1, reason: "busy", differs: "version" } as const

    hold.hold(shown, older)
    hold.hold(shown, newer)
    expect(hold.requestRestart()).toBe(true)
    hold.release(older)
    expect(hold.state().held).toBe(true)
    // The restart the user asked for is still there for the newer look.
    hold.release(newer)
    expect(hold.state().held).toBe(false)
    expect(changes.at(-1)).toEqual({ held: false })
  })

  test("only one wait at a time", async () => {
    const { hold } = holdLog()
    const first = hold.wait(50)

    await expect(hold.wait(50)).rejects.toThrow("already waiting")
    expect(await first).toBe("timeout")
  })
})
