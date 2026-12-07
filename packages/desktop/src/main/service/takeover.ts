import { readFile } from "node:fs/promises"
import { Option, Schema } from "effect"
import type { HoldStore } from "./takeover-hold"

/**
 * What the app finds in the service registration before it starts the service it needs. The registered version is the
 * CLI's version plus the environment fingerprint, the same string `Service.ensure` compares.
 *
 * - `none`: nothing is registered, the registration cannot be read, its owner process is gone, or another process
 *   answers on its port. `ensure` handles every one of these (it starts a service, or clears a dead registration), so
 *   the app does not wait.
 * - `current`: the registered service is the version this app requires.
 * - `idle`: another version, and no session is running in it.
 * - `busy`: another version with `active` sessions running a turn.
 * - `unknown`: another version whose process is alive but which did not say what it is doing: it did not answer in
 *   time, answered `/api/info` with an error, or answered `/api/session/active` in a way that is not understood. It
 *   may well be running a turn, and `Service.ensure` replaces a service of another version however it answers, so
 *   this waits like `busy` does.
 *
 * A registration without a version is another version too: `ensure` replaces it.
 */
export type Incumbent =
  | { readonly kind: "none" }
  | { readonly kind: "current" }
  | { readonly kind: "idle"; readonly running: string | undefined }
  | { readonly kind: "busy"; readonly running: string | undefined; readonly active: number }
  | { readonly kind: "unknown"; readonly running: string | undefined }

/** Replacing stops the old process, which ends a turn that is running in it, so only a service known to be idle goes. */
export function takeoverAction(incumbent: Incumbent) {
  return incumbent.kind === "busy" || incumbent.kind === "unknown" ? ("hold" as const) : ("proceed" as const)
}

// The same shape the client reads (`Info` in packages/client/src/service.ts).
const Registration = Schema.Struct({
  url: Schema.String,
  pid: Schema.Int.check(Schema.isGreaterThan(0)),
  version: Schema.optional(Schema.String),
  password: Schema.optional(Schema.String),
})

const Info = Schema.Struct({ pid: Schema.Number })

/** `/api/session/active`: the sessions running right now, keyed by id. */
const Active = Schema.Struct({ data: Schema.Record(Schema.String, Schema.Struct({})) })

const decodeRegistration = Schema.decodeUnknownOption(Schema.fromJsonString(Registration))

const decodeInfo = Schema.decodeUnknownOption(Schema.fromJsonString(Info))

const decodeActive = Schema.decodeUnknownOption(Schema.fromJsonString(Active))

/** How many sessions the running service reports as active, or undefined when it did not say. */
export function activeCount(status: number, text: string) {
  if (status !== 200) return undefined

  const active = decodeActive(text)

  return Option.isSome(active) ? Object.keys(active.value.data).length : undefined
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"])

/** The registered address when it is on this machine, else undefined. The isolated server's `0.0.0.0` is this machine. */
export function loopbackOrigin(url: string) {
  if (!URL.canParse(url)) return undefined
  const parsed = new URL(url)

  // Another scheme has no origin to ask (`x://localhost` would give "null").
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined

  if (parsed.hostname === "0.0.0.0") parsed.hostname = "127.0.0.1"

  return LOOPBACK.has(parsed.hostname) ? parsed.origin : undefined
}

/** Whether a process with this id exists; one that exists but belongs to someone else counts. */
export function processAlive(pid: number) {
  try {
    process.kill(pid, 0)

    return true
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM"
  }
}

/**
 * Looks at the registered service without changing anything. It only reads `/api/info` and `/api/session/active`, and
 * sends the registered password to the service that registered it and to nobody else.
 */
export async function inspectIncumbent(input: {
  readonly file: string
  /** Whether a registered version is the one the app requires: the test `Service.ensure` applies, not a copy of it. */
  readonly meets: (registered: string | undefined) => boolean
  readonly timeoutMs?: number
  readonly fetch?: typeof fetch
  readonly alive?: (pid: number) => boolean
}): Promise<Incumbent> {
  const request = input.fetch ?? fetch
  const alive = input.alive ?? processAlive
  const text = await readFile(input.file, "utf8").catch(() => undefined)
  const parsed = text === undefined ? Option.none() : decodeRegistration(text)

  if (Option.isNone(parsed)) return { kind: "none" }

  const registered = parsed.value

  if (input.meets(registered.version)) return { kind: "current" }

  // The registration says where to send the password. Only this machine gets it: a file that points anywhere else is
  // not one the CLI wrote, and the process in it is not asked.
  const base = loopbackOrigin(registered.url)

  // A process that is alive and silent may be in the middle of a turn: not knowing is not the same as idle.
  const silent = (): Incumbent =>
    alive(registered.pid) ? { kind: "unknown", running: registered.version } : { kind: "none" }

  if (base === undefined) return silent()

  const headers =
    registered.password === undefined
      ? undefined
      : { authorization: "Basic " + Buffer.from("opencode:" + registered.password).toString("base64") }

  // undefined: no answer at all (refused, reset or timed out).
  const get = (path: string) =>
    request(new URL(path, base), {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(input.timeoutMs ?? 3000),
    }).then(
      async (response) => ({ status: response.status, text: await response.text().catch(() => "") }),
      () => undefined,
    )

  const info = await get("/api/info")

  if (!info) return silent()

  // An error from the health route is the service saying it cannot tell, not that it is gone.
  if (info.status !== 200) return { kind: "unknown", running: registered.version }

  const answered = decodeInfo(info.text)

  // Another process holds the port: the registration is stale and `ensure` clears it.
  if (Option.isSome(answered) && answered.value.pid !== registered.pid) return { kind: "none" }

  if (Option.isNone(answered)) return { kind: "unknown", running: registered.version }

  const active = await get("/api/session/active")

  if (!active) return silent()

  const count = activeCount(active.status, active.text)

  if (count === undefined) return { kind: "unknown", running: registered.version }

  return count > 0
    ? { kind: "busy", running: registered.version, active: count }
    : { kind: "idle", running: registered.version }
}

/**
 * Returns once replacing the registered service is safe: it matches, it is gone, it is idle, or the user asked for the
 * restart. While it is busy (or cannot say) the hold is shown and the service is looked at again every `pollMs`.
 * Resolves "restarted" when the user chose to stop it, "ready" otherwise, "aborted" when `signal` fired (the app is
 * quitting: the caller must not replace anything). `waited` says whether it held at all.
 */
export async function waitForIdleIncumbent(input: {
  readonly inspect: () => Promise<Incumbent>
  readonly hold: HoldStore
  readonly pollMs: number
  readonly signal?: AbortSignal
  /** Called once, with the first reason to wait. */
  readonly onWaiting?: (incumbent: Incumbent) => void
  /** Why the running service does not meet the requirement, for what the hold says. */
  readonly differs: (running: string | undefined) => "version" | "settings" | "current"
}) {
  let waited = false
  // From before the first look: a quit while it is still in flight must not stop a service that may be busy.
  const done = input.hold.examine()
  const me = Symbol("hold")

  try {
    while (true) {
      if (input.signal?.aborted) return { outcome: "aborted" as const, waited }

      const incumbent = await input.inspect()

      if (input.signal?.aborted) return { outcome: "aborted" as const, waited }

      if (takeoverAction(incumbent) === "proceed") return { outcome: "ready" as const, waited }

      if (!waited) input.onWaiting?.(incumbent)
      waited = true

      if (incumbent.kind === "busy" || incumbent.kind === "unknown")
        input.hold.hold(
          {
            active: incumbent.kind === "busy" ? incumbent.active : null,
            reason: incumbent.kind,
            differs: input.differs(incumbent.running),
          },
          me,
        )

      const answer = await input.hold.wait(input.pollMs, input.signal)

      if (answer === "restart") return { outcome: "restarted" as const, waited }
    }
  } finally {
    done()
    input.hold.release(me)
  }
}
