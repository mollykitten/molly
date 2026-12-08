# Routing and spend caps

molly chooses a model only where you said it may, and shows every time it did. Routine requests (titles, summaries, small aux calls) can go to a cheap model; the main turn always uses the model you picked; a stronger model is offered, never imposed, when the work keeps failing; and money has a ceiling that actually stops spending.

Code: `packages/plugin-team/src/routing/` (pure modules, the RPC contract, the ledger), `packages/core/src/plugin/molly/routing.ts` (the server plugin `molly.routing`), `packages/core/src/model-gate.ts` (the one core seam). Tests: `packages/plugin-team/src/routing/routing.test.ts` and `packages/core/test/plugin/molly/routing.test.ts` (real plugin host and session runner, a scripted model, no provider).

## Configuration

Two files, both optional, same shape:

| File | Who writes it | Power |
|---|---|---|
| `$MOLLY_HOME/routing/settings.json` (`~/.molly/routing/settings.json`) | you | decides everything |
| `<project>/.molly/routing.json` | the repository | can only narrow what you set (below) |

```jsonc
{
  "cheap": "openrouter/google/gemini-flash",      // model for routine requests, `provider/model`
  "routes": { "title": "lutheos/small", "compaction": "openrouter/google/gemini-flash" },
  "off": [],                                      // kinds to switch off (a project may add to it)
  "escalation": {
    "model": "anthropic/claude-opus-5-5",         // the stronger model that is offered
    "judgeFailures": 2,                           // "not done" verdicts in a row (default 2)
    "toolFailures": 5,                            // failed tool calls in a row (default 5)
    "auto": false                                 // switch without asking; global file only
  },
  "caps": { "session": 2, "day": 10, "month": 100 },   // dollars; any of them
  "warnAt": 0.8,                                  // fraction of a cap that turns the header amber (global only)
  "allow": ["openrouter/google/gemini-flash"]     // models a project file may name (global only)
}
```

Caps also come from `MOLLY_CAP_SESSION`, `MOLLY_CAP_DAY` and `MOLLY_CAP_MONTH` (dollars); the lower of the file and the environment wins. A file that does not parse is ignored as a whole, and the reason shows in the Team section (`warnings`), so a typo in a cap does not pass as "no cap".

### What a project file can and cannot do

A project file is code that came with the repository, so:

- A cap is `min(your cap, the project's)` per scope. A project can add a cap where you have none and lower yours, never raise it.
- It can switch kinds off and raise the failure counts (offer less often). It cannot lower them.
- It can name a model only when your file lists it in `allow` or already uses it, so a repository cannot send your conversation to a model of its choosing.
- It can never set `auto`, `allow` or `warnAt`.

"Raise the cap once" is state in the plugin's storage, never config, so no file can raise a cap behind your back.

## Routing by request kind

| Kind | What it is | Goes to |
|---|---|---|
| `primary` | the main turn | the model you picked, always |
| `title` | the session title | `routes.title`, else `cheap` |
| `compaction` | the summary that replaces old context | `routes.compaction`, else `cheap` |
| `generate` | aux calls: the sandbox classifier's model step and other one-shot calls | `routes.generate`, else `cheap` |

"Summary" is `compaction` (and `generate` for one-shot summaries).

### The provider constraint

The `experimental.model.resolve` hook may only choose a model of the same provider as the request's own: the credentials and hooks of the selection stay with it, and another provider's model becomes `ModelUnavailableError`. So:

- A route to the same provider is applied through the hook.
- A route to another provider is served by the **session provider's model of the same line** when the catalog lists one (`RoutingRules.sameProvider`): the same model name under the session's provider first (`claude-agent/haiku` → `subq/haiku`), else, when the rule's model is of a cheap line (`haiku`, `flash`, `mini`, `nano`, `lite`, `air`), a model whose id carries every word of its name (`claude-agent/haiku` → `subq/claude-haiku-5-5`; on a gateway `deepseek-v4-flash` → `deepseek-v4.1-flash`, never another maker's `glm-5.3-flash`), the plain one over its `-abliterated` or `-fast` kin, then the cheaper, then the newest (a fixed order, so the same catalog always gives the same pick). Only an enabled, non-deprecated chat model, never one that costs more than the session's model (a free, unpriced or unlisted model counts as 0: a free session never gets a paid stand-in), and never when the session's model already is of that line. The row says so: "Titled by subq/claude-haiku-5-5 (routing rule, in place of claude-agent/haiku of another provider)". There is no per-provider "small model" in this codebase (upstream's `small_model` only migrates into `agents.title.model`), so the line word is the evidence of "cheap": a guess by price alone could pick anything.
- With no such model the session's own model does the work, quietly: the decision is listed in the Team section ("Not routed to X: another provider than the session's, and the session's provider has no model like it…"), never written into the transcript, where it would repeat in every session of that provider. For a title on another provider use the existing `agents.title.model` config, which takes any provider (the hook then leaves it alone: "you chose a model for it").
- A model you pick for a kind yourself is never overridden.

Escalation is different: it uses the **session's model switch** (`session.switchModel`), which is persistent, shown in the model picker and valid across providers.

## Escalation

After N judge "not done" verdicts in a row (the judge's own round counter, read from its messages in the transcript), or N failed tool calls in a row, the next main turn offers `escalation.model`. The card:

> **Switch to anthropic/claude-opus-5-5 for this task?** `openrouter/flash → anthropic/claude-opus-5-5`
> The checks sent this work back 2 times in a row.
> [ Switch ] [ Keep openrouter/flash ]

Nothing changes while the card is open. "Switch" switches the session's model. The offer is made once per streak, and the streak starts over when you next write. With `auto: true` (global file only) it switches without the card and says so in the transcript ("Escalated to X (automatic)").

- Each session has its own streak. The judge's default mode is `executors`, so verdicts usually land on a subagent: that subagent is offered the stronger model for itself. The interactive session is judged only in mode `always`.
- Same provider: the request that raised the card runs on the new model. Another provider: the switch is made, and it takes effect from the next model call.
- Failed tool calls include calls you declined. A decline is not a failed loop, but the plugin cannot tell the two apart yet.

## Spend caps

### Default warnings, no default caps

Out of the box Molly stops **nothing** (`RoutingConfig.DEFAULT_WARN_ABOVE`). Where you set no cap for a scope (neither `caps` in your routing file nor `MOLLY_CAP_*`), it only **warns**: at **$5 in a session** and **$20 in a day**, none for the month. A warning turns the header amber ("$22 spent today") and, once per window, writes one line in the transcript ("$5.40 spent in this session"). It never refuses a call and never opens a card.

The first warning a person ever sees explains itself once: "Spend warnings are on by default… set your own warnings or hard caps in Settings → Models." (the flag `spend-warnings-explained` in the ledger directory keeps it to once).

The numbers are sized for the out-of-the-box OpenRouter models (`models-settings.md`, "Defaults out of the box"): a long brain session on Kimi K3.1 Pro ($0.25 in, $8.10 out per million tokens, mostly cached input) costs a few dollars, so $5 reads "this session is getting long", and $20 is more than a usual day. Why not a hard default: a cap that stops a person in the middle of a task, on a number they never chose, is worse than a warning they can ignore; a runaway loop is bounded by the judge and the tool-failure escalation, and a person who wants a stop sets one.

A **hard cap is the user's own option**: `caps` in the routing file, `MOLLY_CAP_*`, or the cells on Settings → Models. A cap for a scope replaces the warning for that scope (the 80% amber and the 100% stop below apply to it). Existing settings are never rewritten: someone who already set caps keeps exactly those, and a project's `.molly/routing.json` can lower a cap and never raise it. Models that cost nothing per token (a subscription's) add nothing to the ledger, so nothing warns or stops for them.

### What is counted

- **Session**: the cost of the session and everything under it (subagents, automation runs), from the usage the session already records (`session.usage.updated`). A session that began before the ledger did is counted from the moment the ledger first saw it.
- **Day and month**: the same, for every session, plus model calls that belong to no session and are recorded nowhere else: the judge's review, learn reviews, other plugins' `generate.text`. Their usage comes from the provider's reply (or the catalog price) through the gate. A day is your local calendar day.
- Not counted yet: image and video generation, and a turn in flight (a step that starts under the cap may end over it).
- Failures of the accounting itself (a full disk, an unwritable `$MOLLY_HOME`) are logged and never change what a request does; a "No" on a card is never turned into a "go on" by such a failure.

The ledger is `$MOLLY_HOME/routing/ledger.jsonl`, append-only so several servers sharing one home never overwrite each other; each reader keeps its own totals and reads only new bytes.

### What happens

- **80%**: the header cost turns amber and reads "$1.00 of $1.20". Several caps: the header shows the one that is stopped, else the one closest to its limit, else the session's ("today" or "this month" is appended for the other two).
- **100%**: new model calls in that scope are refused before they leave (`ModelGate`, checked for every session request, subagents included, and for `Generate.text`).
  - Your main turn, or a subagent's under it, raises a card: **Spend cap reached** `$2.03 of $2 this session` — [ Stop ] [ Raise the cap once ]. Stop is the filled default. "Raise the cap once" adds one more cap's worth for that window (this session, today, this month); reaching the new limit asks again. Parallel subagents hitting the same cap share one card, and ending the session with the card open releases the window. Raising one window can leave another past its limit (the day, the month): each is asked in turn before the call goes.
  - Titles, compactions, the judge, learn reviews and automation runs **stop without a card**, but not silently: one warning in the log, one line in the Team section, and one note in the session ("Background work stopped at the day cap: … Raise the cap in Settings → Models, or continue in the next window."), shown when you next open it. The judge treats a refused review like an unreachable reviewer ("not independently verified"), so work is never accepted unchecked.
  - A refused or failed model call is never an approval. The Auto reviewer (`packages/plugins/molly-sandbox`) turns a refusal, a cap, a timeout or an answer it cannot read into a question to the person (`ask`), not into `allow` and not into `deny` (a test in `modes.test.ts` holds this).
- The card is asked even when your permission rules allow everything, and it is denied when nobody is present to answer (an unattended run).
- A refused call fails with the message "Spend cap reached (…). Raise the cap in your molly routing settings, or continue tomorrow." (`session error type: spend.cap`).

## Where you see it

| Where | What |
|---|---|
| Session header | the cost reads "$0.41 of $2" when a cap is set |
| Approval card (`molly.routing.escalate`, `molly.routing.cap`) | the two cards above, in the one card system |
| Team tab, "Routing" | a line per kind with its model, the escalation rule, and every decision of this session and its subagents |
| Team tab, "Spend caps" | each cap with spent of limit and "close" / "stopped", and today's background spend |
| Transcript | a short row per decision: "Titled by openrouter/cheap (routing rule)", "Escalated to anthropic/claude-opus-5-5: …", "Stopped at the session cap: …" |

Only an escalation row is a message the model reads: it is written at once, because the model should know its model changed. Every other row (a routed or skipped request, a spend note, a cap stop) is for the user only. It carries `metadata.transcriptOnly: true` (`SessionTranscriptOnly` in core), so no prompt, compaction summary, `session_search` read or plugin read includes it (`ctx.session.context` leaves it out for every plugin: a review, a fork's context, a learn digest; `SubsessionNotes.transcript` checks it too): read as user input, "Not routed to claude-agent/haiku: another provider…" made a model conclude that Haiku roles could not run in the session at all. These rows are written when the execution ends, without waking the session, so they reach the transcript with the next turn.

A row that is still waiting in the inbox is not input: `SessionInbox.plan` and `has` in core skip transcript-only notes, so a wake or a resume (`interrupt({ resume: true })`, a revert undone, the note's own write) that finds only such rows runs no turn and calls no model. The rows wait until real input is promoted and go along with it, in the order they were written; a note behind queued input waits for the next steered input.

## Data for the settings screen (`molly.routing` RPC)

`state({ sessionID })` returns what the settings branch can bind to without reading files itself: `configured`, `rules[]` (kind, model, `active`/`off`/`unset`), `escalation` (model, counts, `auto`, the session's streak and the latest offer's state), `caps[]` (scope, cap, limit, spent, ratio, level), `header`, `backgroundToday`, `decisions[]` and `warnings[]`. `changed({ sessionID })` is published when any of it changes. Writing the config is the settings branch's job. Settings → Models (`models-settings.md`) writes `$MOLLY_HOME/routing/settings.json`, and one thing in `<project>/.molly/routing.json`: a project's own `caps`, which it may only set at or below the user's cap (the server refuses a higher amount). It never writes any other key of a project's routing file.

## Checked in the packaged app

Built with `OPENCODE_CHANNEL=latest OPENCODE_VERSION=0.2.0-routing`, launched through `script/molly-smoke-launch.sh` under a fake home outside any temp directory, against `script/molly-mock-model.mjs` (a scripted OpenAI-compatible model on 127.0.0.1: 1000 prompt tokens a turn, priced at $0.50 per turn in the config; no provider, no money). Settings: `cheap: mock/cheap`, `escalation.model: mock/big`, `caps.session: 1.2`. The window of a background Electron app does not repaint, so the pictures are of the same server's own UI opened in the built-in browser (it serves the same renderer).

| Step | What the app showed |
|---|---|
| Turn 1 | the title came from `mock/cheap` ("Titled by mock/cheap (routing rule)" in Team), the turn from `mock/auto`; header "$0.50 of $1.20" |
| Turn 2 | header "$1.00 of $1.20" in amber, 83% |
| Turn 3 | started below the cap, ended at $1.50 |
| Turn 4 | the model was not called; the card "Spend cap reached, $1.50 of $1.20 this session" |
| Raise the cap once | the turn ran, header "$2.00 of $2.40" |
| Turn 6 | past the new limit, the card came back; Stop ended the turn with the session error `spend.cap` and the mock never saw the prompt |
| Team tab | Routing rules, the escalation rule, the three decisions, "This session $2.50 of $2.40 · stopped" |

Each step was checked on screen; the screenshots were not kept. Not checked in the app: the escalation card (it needs the judge and a second scripted model; it is covered by `routing.test.ts` with the real judge and a mock reviewer), and an automation or learn review stopping at a cap (covered by tests).

## Known limits

- The Quiet inspector's short Team list is unchanged; Routing and Spend are in the Team tab that its Details link opens.
- Strings are English only (RU arrives through i18n with the rest).
- Image and video tools are not behind the gate.
- The first turn of a session that began before the ledger did is not counted (its first usage event already includes that turn). Later turns are.
- The judge's and learn's spend counts toward the day and month, not toward a session's cap: those calls name no session.
- The header of a session refreshes when that session's own cost moves; a day or month amount that grew in another session shows at the next change here.
- A settings file must be a regular file under 64 KB; anything else (a link to a pipe, a huge file) reads as "no file", with a warning in the log.
- With the user's `auto` off, an automation run is never asked to switch models (nobody is there to answer); it stays on its model.
- Escalation across providers lags one model call (above).
- A decline is counted as a failed tool call (above).
- After Stop the session shows no message of its own: the refusal is a session error (`spend.cap`) that this renderer does not draw, and the "Stopped at the cap" row is written without waking the session, so it reaches the transcript with the next turn. A transcript row that neither wakes the model nor waits for a turn needs a message type that does not exist yet.
