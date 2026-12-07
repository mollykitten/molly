export * as MollyUsagePlugin from "./usage.js"

import { define } from "@opencode/plugin/effect/plugin"
import { MollyUsage } from "@opencode/schema/molly-usage"
import { Ledger } from "@molly/plugin-team/routing"
import { UsageClaude, UsageOpenRouter, UsageSpend, UsageState } from "@molly/plugin-team/usage"
import { Duration, Effect, Option, Stream } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import path from "node:path"
import { App } from "../../app.js"
import { Config } from "../../config.js"
import { Integration } from "../../integration.js"
import { Provider } from "../../provider.js"
import { SharedCache } from "../../shared-cache.js"
import { foldSettings } from "../provider/configured.js"
import { activeCredential } from "../provider/credential-settings.js"
import { MollyBrand } from "./brand.js"
import { MollyHome } from "./home.js"

export const PLUGIN_ID = "molly.usage"

const openrouterIntegration = Integration.ID.make("openrouter")
const OPENROUTER_BASE = "https://openrouter.ai/api/v1"
/** How long the answer about a key stays fresh. The page asks as often as it likes; the endpoint is asked at most this often. */
export const KEY_TTL = Duration.minutes(1)
/** The least time between two asks that skip the cache. */
const FORCE_GAP_MS = 10_000

/** Lets one in every `gap` ms through: true for the first ask and for the first after the gap, false in between. */
export function throttle(gap: number) {
  let last = Number.NEGATIVE_INFINITY

  return (now: number): boolean => {
    if (now - last < gap) return false
    last = now

    return true
  }
}

/** The address the OpenRouter provider talks to: the user's own setting (a proxy, a mirror), else OpenRouter's. */
export function resolveBaseURL(input: unknown): string | undefined {
  if (input === undefined || input === null || input === "") return OPENROUTER_BASE
  const trimmed = String(input).trim().replace(/\/+$/, "")
  const parsed = URL.parse(trimmed)

  return parsed && (parsed.protocol === "http:" || parsed.protocol === "https:") ? trimmed : undefined
}

/**
 * One ask of the key endpoint, with the key the user connected and nothing else of theirs. Every outcome is a row, never a
 * failure: a key that cannot be asked must not take the page down, and the row's note names no key and no header.
 */
export const askKey = (
  http: HttpClient.HttpClient,
  apiKey: string,
  userAgent: string,
  options: { readonly now?: () => number; readonly baseURL?: string } = {},
) =>
  http
    .execute(
      HttpClientRequest.get(`${options.baseURL ?? OPENROUTER_BASE}/key`).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.bearerToken(apiKey),
        HttpClientRequest.setHeaders({ ...MollyBrand.referer(), "User-Agent": userAgent }),
      ),
    )
    .pipe(
      Effect.flatMap((response) =>
        response.status >= 200 && response.status < 300
          ? response.json.pipe(Effect.map((body) => UsageOpenRouter.rowFromKey(body, (options.now ?? Date.now)())))
          : Effect.succeed(UsageOpenRouter.failedRow(response.status)),
      ),
      Effect.timeout("10 seconds"),
      Effect.catch(() => Effect.succeed(UsageOpenRouter.failedRow(undefined))),
    )

/**
 * The Claude subscription's limits, kept for the whole process: they belong to the account, not to a project, and the
 * server runs one plugin instance per project. The SDK reports them only with a reply, so this is empty until then.
 */
export const claude = new UsageClaude.Limits()

/**
 * Settings → Models and the model picker read usage here (`MollyUsage` in `@opencode/schema`):
 *
 * - Claude: what the SDK's own `rate_limit_event` told. The provider keeps the last one of a step in the step's
 *   `native` data; this plugin reads it from `session.step.ended`. Molly reads no Claude credentials and asks no
 *   Anthropic endpoint.
 * - OpenRouter: `GET /key` with the key the user already connected, kept for a minute (`SharedCache`).
 * - Everything else: what Molly counted in its own ledger (`routing-and-spend.md`).
 */
export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    const cache = yield* SharedCache.Service
    const http = yield* HttpClient.HttpClient
    const mayForce = throttle(FORCE_GAP_MS)
    const providers = yield* Provider.Service
    const config = yield* Effect.serviceOption(Config.Service)
    const ledger = new Ledger(path.join(MollyHome.routing(), "ledger.jsonl"))

    // The same settings the OpenRouter provider reads: the stored key, or one in the config, and the user's own base URL.
    const readSettings = Effect.fnUntraced(function* () {
      const current = (yield* providers.get(Provider.ID.openrouter))?.settings
      const entries = Option.isSome(config) ? yield* config.value.entries() : []

      return foldSettings(entries, Provider.ID.openrouter, current)
    })

    const openrouter = (force: boolean) =>
      Effect.gen(function* () {
        const { credential } = yield* activeCredential(ctx, openrouterIntegration)
        const settings = yield* readSettings()
        const configured = typeof settings?.apiKey === "string" && settings.apiKey !== "" ? settings.apiKey : undefined
        const key = credential?.type === "key" ? credential.key : configured
        const baseURL = resolveBaseURL(settings?.baseURL)

        if (key === undefined || baseURL === undefined) return undefined

        return yield* cache.get({
          key: `usage:openrouter:${SharedCache.fingerprint(key)}:${baseURL}`,
          interval: KEY_TTL,
          force,
          load: askKey(http, key, App.useragent(ctx.app), { baseURL }),
        })
      }).pipe(Effect.catch(() => Effect.succeed(UsageOpenRouter.failedRow(undefined))))

    const state = (force: boolean) =>
      Effect.gen(function* () {
        const now = Date.now()
        try {
          ledger.refresh()
        } catch {
          // A ledger that cannot be read shows no spend; it never stops the page.
        }
        const row = yield* openrouter(force)
        const titles = new Map<string, string>()
        yield* Effect.forEach(
          UsageSpend.sessions(ledger.totals, () => undefined),
          (entry) =>
            ctx.session.get({ sessionID: entry.sessionID as never }).pipe(
              Effect.map((session) => {
                if (session.title) titles.set(entry.sessionID, session.title)
              }),
              Effect.ignore,
            ),
          { concurrency: 4 },
        )
        return UsageState.build({ now, claude, ...(row ? { openrouter: row } : {}), totals: ledger.totals, title: (id) => titles.get(id) })
      }) satisfies Effect.Effect<MollyUsage.State, unknown, unknown>

    const rpc = yield* ctx.rpc
      .register(MollyUsage.Definition, {
        state: () => state(false).pipe(Effect.orDie),
        // An ask the user triggers, but not more often than every ten seconds: a held-down button must not become a request storm.
        refresh: () =>
          Effect.suspend(() => state(mayForce(Date.now()))).pipe(Effect.orDie),
      })
      .pipe(Effect.orDie)
    const notify = () => rpc.events.emit("changed", {}).pipe(Effect.ignore)

    yield* ctx.event.subscribe({ types: ["session.step.ended"] }).pipe(
      Stream.runForEach((event) =>
        Effect.gen(function* () {
          // The Claude Agent provider keeps the last `rate_limit_event` of a step in the step's native data.
          const native = event.data.native as unknown
          const info = typeof native === "object" && native !== null ? (native as { rateLimit?: unknown }).rateLimit : undefined
          if (typeof info !== "object" || info === null) return
          const invalid: string[] = []
          const changed = claude.update(info as UsageClaude.SdkRateLimitInfo, Date.now(), invalid)

          for (const line of invalid) yield* Effect.logWarning("molly usage left out a value of Claude's rate limit event", { line })
          if (changed) yield* notify()
        }).pipe(
          Effect.catchCause((cause) => Effect.logWarning("molly usage could not read a step's rate limit", { cause })),
        ),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
})
