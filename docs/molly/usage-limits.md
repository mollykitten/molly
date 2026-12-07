# Usage limits and spend

What is left of a Claude subscription window, what an OpenRouter key has left, and what Molly's sessions cost. It shows
where the user picks a model and in Settings → Usage, in the Quiet style, and warns once at 80% and once at 95% of a window.

Molly never reads Claude's credentials, its keychain entry or `~/.claude/.credentials*`, and never calls Anthropic with a
subscription token. The Claude numbers are what the Claude Agent SDK itself reports in its message stream, nothing more.

## What the user sees

| Where | What |
|---|---|
| Model picker, under a provider's name | One short line. `42% of 5-hour window, resets 18:40`, `$12.30 left`. Before Claude's first reply: `unknown until the first reply`. A key that could not be asked: `usage unavailable`. The group header above already names the provider. |
| Settings → Usage | A bar for each window and for the key (amber from 80%, red from 95%), with what is used and when it resets. A bar is a `role="meter"` with a name, a value and a text that also says the level in words ("close to the limit", "almost out", "limit reached"), so the color is not the only carrier. The Refresh button waits while a refresh is out. Then Molly's spend: today and this month, by day (14 days) and by session (10), and a link to the spend caps in Models. |
| A toast | `Claude: 82% of 5-hour window used`, `OpenRouter: 96% of the key limit used`, with the reset time and a button to the Usage page. 80% and 95% each speak once per window. |

Why a page of its own and not a block in Models: Models is already roles, slots, routing, caps and profiles. Usage is read,
not edited; it refreshes every minute and is opened to look, not to configure. Spend caps stay in Models, where they are
set, and the Usage page links to them.

The reset reads as `in 25 min` under an hour, `18:40` later today, `Mon 09:00` after that. Numbers and times come from `Intl`,
never from the string, and the Russian strings follow `i18n-ru.md` ("лимит расходов" for spend cap, "использование" for usage).

## What the Claude Agent SDK gives, and what it does not

Checked in `@anthropic-ai/claude-agent-sdk` 0.3.301 (`sdk.d.ts`), in its docs, and in the recorded sessions under
`packages/core/test/plugin/provider/claude-agent/fixtures/recordings/`.

- **`rate_limit_event`** (`SDKRateLimitEvent`): the SDK sends it when the plan's limit information changes. Its
  `rate_limit_info` has `status` (`allowed`, `allowed_warning`, `rejected`), `resetsAt` (a Unix time), `rateLimitType`
  (`five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`, `seven_day_overage_included`, `overage`), an optional
  `utilization`, and overage fields.
- **`unifiedWindows`**: not in the SDK's types, but in every recorded event: `{ five_hour: { utilization: 0.05, resetsAt: 1792833000 } }`.
  This is where the share of each window comes from; the top-level `utilization` is absent on an `allowed` event in the
  recordings. Molly reads it as optional.
- **Units.** `resetsAt` is in seconds in every recording (the docs do not say; Molly reads a value below 1e11 as seconds, the
  rest as milliseconds). `utilization` is a **fraction from 0 to 1** (`0.05` is 5%; the Python SDK's docs say so, and the recorded `controls.jsonl` has
  `0.05` for a window that is 5% used; `usage-claude-recording.test.ts` and `usage.test.ts` pin that). Molly does not guess
  percents: a value that is not a number from 0 to 1 is invalid, is left out of the meter, and the plugin logs a warning
  (`molly usage left out a value of Claude's rate limit event`) with the window and the value. The window keeps its status.
- **Status.** `status` counts as much as the share: `allowed_warning` is a warning and `rejected` a reached limit, with or
  without a share. The level of a window is the worse of what its share and its status say. A warning with no share is a
  window with no number: the page draws the bar at the first warning level and says "Close to the limit", the picker says
  `5-hour window: close to the limit`, and a toast warns once. `surpassedThreshold` is not read: its unit is not documented
  and no recording has it.
- Not given: the plan's name or size, the number of tokens or dollars a window holds, what is left in absolute terms, and
  anything before the first reply. The result message has `total_cost_usd` and per-model usage for one turn, which is an estimate
  of cost, not a quota.
- **Not used on purpose:** the SDK also has a control request, `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`,
  that asks the bundled CLI for the `/usage` data. Its name says it may change in any release, and it makes the CLI call
  claude.ai with its own login. The brief for this page was the stream only; using that request is a separate decision.

A Claude login billed to API keys has no plan limits: the SDK sends no `rate_limit_event`, and the row stays "unknown until
the first reply". A turn that ends on the limit itself (`rejected`) fails through the error path (`claude-agent-error.ts`) and
carries no step data, so the meter does not jump to 100%; the user sees the limit error as before.

## How the server builds it

```
rate_limit_event ──▶ convert-claude-stream.ts ──▶ step finish metadata (native.rateLimit)
                                                      │ session.step.ended
                                                      ▼
             Claude adapter ┐                    molly.usage plugin ──▶ RPC `molly.usage` (state, refresh, changed)
OpenRouter adapter (GET /key) ┼─▶ UsageState.build ─▶ window: Quiet picker line, Usage page, toasts
 Spend adapter (ledger) ┘
```

- **Model.** `MollyUsage` (`packages/schema/src/molly-usage.ts`). A `Window` is one meter: `provider`, `window`, `unit`
  (`fraction` or `usd`), `used`, `limit`, `remaining`, `resetsAt`, `status`, `source` (`sdk-stream`, `openrouter-key`,
  `spend-ledger`) and `updatedAt`. A `Row` is what the server knows about one provider: `ready`, `unknown` or `error`, a note
  and its windows. `State` is the rows plus the days and the sessions of the ledger. The model has no provider in it; the
  window draws every meter the same way.
- **Adapters** are pure modules in `packages/plugin-team/src/usage/` (`claude.ts`, `openrouter.ts`, `spend.ts`, joined by
  `state.ts`), tested on fixtures. The plugin (`packages/core/src/plugin/molly/usage.ts`, id `molly.usage`) wires them to the
  server: events in, RPC out.
- **Claude.** The provider keeps the last `rate_limit_event` of a step in the step's native data. The plugin reads it from
  `session.step.ended` and keeps the last window of each kind for the whole process (the limits belong to the account, not
  a project). A window whose reset time has passed is dropped: a number from before a reset says nothing about the new window.
  A later event that says less (a status only) keeps the share it already had, unless the window moved to a new reset time.
  Inside one window (the same reset time) a share never goes down: an older, lower value that arrives late is ignored.
- **OpenRouter.** `GET <base URL>/key` with the key the user already connected (or the one in the provider's config), at
  OpenRouter's address or the user's own base URL setting, kept for a minute in the shared cache; `refresh` skips the cache, at most once every ten seconds on the server. The meters: the key's credit limit (`limit`, `limit_remaining`, the next reset
  computed from `limit_reset` as UTC midnight, Monday midnight or the first of the month) and what the key spent today and
  this month (`usage_daily`, `usage_monthly`). OpenRouter counts those two in UTC, not in the user's local day, so the picker line says `$1.50 spent today, UTC`. A key without a limit has spend only. `GET /credits` needs a management key
  and is not used. Every outcome is a row: a refused key, a server error and a network failure each give an `error` row whose
  note holds no key and no header. The request carries `User-Agent` and the Molly attribution headers like the model list does,
  and no trace headers (the shared client has them off under the Molly brand).
- **Other keys.** What Molly counted itself: the ledger of `routing-and-spend.md`, as today, this month, by day and by
  session. These are the numbers the spend caps use.

The RPC is for the window only. It is not on Code Mode's route list, so an agent cannot call it (`security-boundary.md`).

## Warnings

`MollyUsage.WARN_LEVELS` is `[0.8, 0.95]`. The window (`quiet/usage/alerts-host.tsx`) reads the state when the server says a meter moved and every five minutes (a screen that shows the meters reads every minute while it is open), and shows a toast
when a window crosses a level it has not announced. A window is told apart by provider, name and reset time, so the levels
count again when it starts over. A jump over both levels warns once, at the higher. What was announced is kept in this
device's `localStorage` (`molly.usage.warned.v1`, forgotten a day after the window's reset), so a reload does not repeat it.
A key's credit warns by the share of its limit. Molly's own spend does not warn here; it has caps (`routing-and-spend.md`).

## Adding a provider (Codex and the others)

A provider that reports limits needs one adapter and no change to the model or the UI:

1. Write a function that turns the provider's own report into a `Row` of `Window`s (`provider` is its id, `unit` is
   `fraction` or `usd`, `source` names the origin; add a `Source` value in `molly-usage.ts` if none fits).
2. Feed it from where the data arrives: an event the provider keeps in step metadata like Claude, or a request with the key
   Molly already holds like OpenRouter (put it behind the shared cache, ask at most once a minute; a connected key is then asked about every five minutes in the background and every minute while the Usage page or the model picker is open).
3. Put the row into `UsageState.build` in `molly.usage`.
4. Add the provider's name to `PROVIDER_NAMES` in `quiet/usage/view.ts` and the ids of its windows to `WINDOW_LABELS` (an
   unknown window is shown by its id, so nothing breaks before this), with the strings in `en.ts` and `ru.ts`.
5. Show the line in the picker by adding the provider's id to the header in `providers/models/select-dialog.tsx`.

Nothing is built for Codex yet: its limits are not read anywhere in Molly, and this page does not guess them.

## Where the code is

| What | Where |
|---|---|
| Model and RPC | `packages/schema/src/molly-usage.ts` |
| Adapters, state, tests | `packages/plugin-team/src/usage/` |
| Server plugin, RPC, event, `askKey` | `packages/core/src/plugin/molly/usage.ts` (test: `test/plugin/molly/usage-rpc.test.ts`) |
| Day and session lists | `Totals.dayList`, `Totals.rootList` in `packages/plugin-team/src/routing/spend.ts` |
| Window: client, data, view, alerts | `packages/app/src/quiet/usage/` (`client.ts`, `data.ts`, `view.ts`, `alerts.ts`) |
| Page, picker line, alert host | `usage/page.tsx`, `usage/line.tsx`, `usage/alerts-host.tsx`, the header of `providers/models/select-dialog.tsx` |
| Kit | `Meter` takes a `level` (`ok`, `warn`, `high`) |
| Lab | `quiet/usage.lab.tsx`: no data, plenty, some, almost out, resets soon, rejected, key error, unavailable, loading, the picker lines |
| Checks | `quiet/usage/*.test.ts`, `e2e/regression/quiet-usage.spec.ts` |

## Known limits

- The line is in the desktop model dialog. The mobile model drawer does not have it yet.
- The note of an `error` row is English text from the server, shown only in the Usage page's notice, which has its own
  translated sentence; the note itself is not shown.
- Claude's meters come with replies. Until one arrives, and after a window's reset until the next one, the row is "unknown".
  The windows listed are the ones the CLI reports (`unifiedWindows` and the event's own window); a plan that reports only
  the 5-hour window shows only that one.
- The spend lists count what the ledger has seen since it began, by the user's local day, as the spend caps do.
- The warnings are remembered per device, not per account: two machines each warn once.
- Two app windows on one server each poll the state and each can show a toast. The memory of what was announced is in
  `localStorage`, which both windows share, but they read and write it without a lock, so a race can show one warning twice.
- The `changed` event comes only from the plugin instance that saw the Claude event. A window connected to another instance
  of the server learns of a new Claude meter at its next poll (a minute while the Usage page is open, five minutes otherwise).
