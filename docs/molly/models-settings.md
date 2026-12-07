# Settings → Models

One screen for "which model does what". It is a Quiet settings page (`packages/app/src/quiet/settings/models*.ts*`) over one RPC, `molly.models` (contract `packages/schema/src/molly-models.ts`, server `packages/core/src/plugin/molly/models-settings.ts`). There is no artboard for it. The layout follows `ux-map.md` and the Safety page's own pieces: plain text and hairlines, no chips, no glow.

## Defaults out of the box

User's decision (2026-12-06): Molly must work sensibly on **OpenRouter models, without any Claude model**. A person connects one OpenRouter key and every slot, role, the Auto reviewer and a new session's model have an answer. Claude (the Claude Agent provider, a subscription) is an option a person connects, never the default. The lists live in `packages/plugin-team/src/models.ts` (`TeamModels.defaults`, `TeamModels.brain`); the Auto reviewer keeps a copy in `packages/plugins/molly-sandbox/src/auto-model.ts`, and `packages/core/test/plugin/molly/models-defaults.test.ts` fails if the copy drifts or a Claude model gets in.

| Slot (who uses it) | Model on OpenRouter | $ per 1M tokens in / out | Context | Why |
|---|---|---|---|---|
| **brain**, and `standard` (implementer, verifier, code-reviewer) | `moonshotai/kimi-k3.1-pro` | 0.253 / 8.10 | 1,048,576 | Best result among the non-Claude candidates with tool calling on the Terminal-Bench-style table at tbench.ai (59.7% with Claude Code as the harness, 24 Oct 2026; GLM 5.4 44.2%, Grok 4.7 38.8%), 34 providers on OpenRouter. Cheap input, expensive output: fine for an agent that reads far more than it writes. Has a built-in profile (`kimi-k3`). |
| `fast` (scout, researcher), and the **Auto reviewer** | `deepseek/deepseek-v4-flash` | 0.09 / 0.18 | 1,048,576 | The cheapest model that still calls tools reliably in a loop: it is the model the Terminal-Bench harness (#27) already ran. 12 providers. A neighbour in the same family (V4.1 Flash) scores 38.5% on the tbench.ai table; the exact id has no row of its own. Built-in profile `deepseek-v4-flash`. The Auto reviewer only answers short allow/deny questions, so a flash model is enough. |
| `advisor` | `openai/gpt-6.2-sol` | 2.00 / 10.00 | 1,050,000 | The highest Artificial Analysis Intelligence Index (57) among the non-Claude models with tools, and another vendor than the brain, so the second opinion is not the brain's own. Called rarely. `gpt-6.2-astra-pro` ($8 / $40) is stronger on the tbench.ai table (62.1%) but costs four times as much for a call made a few times a session. GPT is already tuned upstream (named empty profile `gpt`). |

Fallbacks, used in this order when the first model is not in the account's list (a model leaves the catalog, or the account has no access to it):

| Slot | 2nd | 3rd |
|---|---|---|
| brain, `standard` | `z-ai/glm-5.4` (1.40 / 4.40, 1M, tbench.ai 44.2%) | `x-ai/grok-4.7` (2.00 / 6.00, 500k, 38.8%) |
| `fast`, Auto reviewer | `z-ai/glm-5.3-flash` (0.0356 / 0.0815, 1M, 37 providers; tbench.ai 37.0%) | `minimax/minimax-m3.1-flash` (0.075 / 0.30, 1M, 11 providers) |
| `advisor` | `x-ai/grok-4.7` | `z-ai/glm-5.4` |

Every id above was read from OpenRouter's public catalog (`GET https://openrouter.ai/api/v1/models`, no key, 2026-12-06): each lists `tools` and `tool_choice` in `supported_parameters`, none has an `expiration_date`, and the prices are the catalog's `pricing.prompt` and `pricing.completion` times 1,000,000. Provider counts come from `GET /api/v1/models/<id>/endpoints`. Benchmarks are read from tbench.ai/leaderboard and artificialanalysis.ai/leaderboards/models by the research step; they were **not** reproduced here, they come from different harnesses (Claude Code, Codex, Grok Build) and are not comparable to each other, and the tbench.ai table was not confirmed to be Terminal-Bench itself. No SWE-bench Verified row exists for these models, and tool-call reliability (BFCL, tau-bench) was not checked. The choice is a reasoned starting point, not a measurement; `bench/` is how it gets replaced. No request was made to any model.

Profiles (`model-profiles.md`): `kimi-k3`, `deepseek-v4-flash`, `glm-5` and the empty `gpt` already existed; `minimax-m` and `grok-4` are new, built on the shared `open-model` base (all of it a guess, marked as one). A test checks that every default has a profile other than the empty fallback.

What happens in each setup:

| Connected | Brain (new session) | Slots, roles, Auto reviewer |
|---|---|---|
| OpenRouter | the first brain default that the account lists (set by the OpenRouter provider plugin, only while no `model` is configured and nobody else set a default) | the table above |
| OpenRouter and Claude Agent | the same, OpenRouter wins | the same |
| Claude Agent only | what the person picks (the app sets none) | mapped, but not a default: `fast` and Auto reviewer to `claude-agent/haiku`, `standard` to `claude-agent/sonnet`, `advisor` to `claude-agent/opus` (`TeamModels.viaClaudeAgent`) |
| Another provider only | what the person picks | roles run on the model of the session that starts them; the advisor is unavailable until a model is set |
| Nothing | nothing to pick | the Models page shows the hint "Connect OpenRouter (or any provider) in Settings → Providers, and Molly picks its models." (`view.setup.hint`), and the advisor's refusal carries the same line |

**Where the UI leads a new person.** The first-run setup's models step (`quiet/onboarding/steps.tsx`) puts an OpenRouter block first: a key field (the kit's `SecretField`), "Save key", and once the server has it, "OpenRouter is connected". The key goes to the server through the same `connect.key` call as Settings → Providers, and the field is cleared when the server answers; it is held only in the field, never read back, logged or stored by the page. Below it come "Other providers" (the same list, without OpenRouter and Claude Agent, which would be there twice) and last the Claude subscription (`claude auth login`), marked optional. Settings → Models shows a boxed "Connect OpenRouter" hint on top while `view.setup.provider` is not `openrouter` (nothing connected, Claude Agent only, or another provider): one line per case, in the window's language (the server's own `setup.hint` is English and is not shown): with no models at all it says so, and where the person already has models it names only what one OpenRouter key adds, never "no models yet". The block has a button that opens Providers with OpenRouter's key form already open (`/settings?tab=providers&connect=openrouter`). The page's own section descriptions wrap (a kit class collision made the sidebar's nowrap title style clip them; the sidebar's label class is now `qk-section-label`). The hint goes away on its own when OpenRouter is connected, because the page reads the setup again when it opens. No default text of the UI names a Claude model; the Claude Agent models appear only as options while that provider is connected (`CLAUDE_OFFERS`).

The advisor's built-in defaults skip the model of the session that calls it (a person on `openai/gpt-6.2-sol` gets the next default; a Claude-only person on Opus gets "unavailable"), because a second opinion from the same model is none. A model the person chose for the advisor is used as it is.

A choice of the person (`slots.json`, `agents.<role>.model`, a model named in the call, a `model` in config) always comes before a default and is never replaced by one.

Default spend limits (`routing-and-spend.md`): **warnings only**, $5 in a session and $20 in a day, nothing stops. A hard cap is the person's own option (Spend caps below). A long brain session on Kimi K3.1 Pro costs a few dollars, a day of work well under $20. Someone who already set caps keeps them untouched.

### What the Auto reviewer sees, and where it goes

In Auto mode a model answers the permission questions a person would have been asked (`packages/plugins/molly-sandbox/src/reviewer.ts`). It is shown: the action itself (the shell command as written, or the tool and path, a fetch's URL and header names), the working directory, the rule that asked, the person's own latest typed messages (up to 6, 1,200 characters each; for a subagent, the root session's, plus the brief an agent gave it, marked untrusted), and a tail of the last 8 actions as short lines like `shell: git status`. It is **never** shown tool output, file contents or the agent's replies. A command may still contain what its author wrote into it (a token pasted into a `curl`), and that goes along. Any failure, timeout or unclear answer is an `ask` to the person, never an approval.

That text goes to OpenRouter and on to whichever provider serves the model. For these helper calls (the Auto reviewer, the shell classifier and the judge: every stateless `generate.text` on OpenRouter, `packages/core/src/plugin/molly/privacy.ts`) Molly sends the request with `provider: { data_collection: "deny" }`, which OpenRouter reads as "only endpoints that do not train on this data" (OpenRouter docs, Provider Routing). `allow_fallbacks` stays on, and OpenRouter picks a fallback only among endpoints that meet the same condition, so a fallback never carries the request to a provider that collects. Two limits are real: `deny` is about *training*, an endpoint may still *retain* prompts (`zdr: true` would exclude those, and is not set: it narrows the choice much further), and if no endpoint of the model qualifies OpenRouter answers 404, which for the reviewer means a question to the person until the model is changed. The public endpoints list does not expose each endpoint's data policy, so which of the default models keep an eligible endpoint was **not** checked; each has several third-party hosts, which is the reason for expecting yes.

`MOLLY_OPENROUTER_DATA_COLLECTION=allow` (also `off`, `0`, `false`, `no`) turns it off. The brain's own conversation is not covered: it carries file contents and the person's own request, and forcing `deny` on it could leave a model with no endpoint, so it follows the OpenRouter account's privacy setting (openrouter.ai, Settings → Privacy).

Replacement candidate at the next review: `deepseek/deepseek-v4.1-flash` for `fast` and the Auto reviewer, once the catalog lists it with tool calling and a price at or below V4 Flash's, and a benchmark row of its own exists (today only the neighbour's, 38.5%, is known).

## What is on it

| Section | Shows | Changes | Written to |
|---|---|---|---|
| Roles | brain, scout, researcher, implementer, verifier, code-reviewer, advisor: the model in use, where it comes from (your config, project config, default, inherited, none), and "an agent file overrides it" when the config names one model and the role runs another | a picker per role, for "Your config" or "This project" (a segment above the table) | `agents.<role>.model` in the config the loader reads last in `Global.config` (`~/.config/molly/opencode.jsonc`) or the project root (`opencode.jsonc`, or `opencode.json` if that is the one that exists) |
| Slots | `fast`, `standard`, `advisor`: which roles use it, the default, the choice | a picker; for `fast` and `standard` it offers `claude-agent/haiku` and `claude-agent/sonnet` first while the Claude Agent provider is connected and signed in (the defaults themselves are OpenRouter's, see above) | `$MOLLY_HOME/team/slots.json`, the user's only |
| Routing | the cheap model (titles, summaries, aux calls), the stronger model and its rule (judge failures, failed tool calls), switching without asking | two pickers and a switch, all in the user's file | `$MOLLY_HOME/routing/settings.json`, patched in place |
| Spend caps | session, day and month: yours, the project's, the one in force, spent today and this month | a cell each, yours and the project's | yours in the routing file above; the project's in `<project>/.molly/routing.json` |
| Profiles | the profile list from `molly.profiles` (name, patterns, source, what it sets, guesses marked), and the state of the project's `.molly/profiles.json` | nothing | nothing |

The billing words are the server's. "Runs on your Claude subscription" appears next to a Claude Agent model only when `claude/billing.ts` said `subscription` (from the integration's `metadata.billing`), and "Uses an API key, not your subscription" when it said `api`. While it has not said anything the page claims nothing. Claude Agent models are not offered while the integration has no connection, or its connection has a problem (signed out).

## Rules the page keeps

- **A project can only lower a cap.** The page refuses a project cap above yours before it asks, and the server refuses it again (`invalid`). "Yours" is the user's routing file lowered by `MOLLY_CAP_SESSION|DAY|MONTH`, so the environment counts as the user's. Raising your own cap later never touches the project's file; the cap in force stays the lower of the two.
- **This writes a project file.** `routing-and-spend.md` first said the settings side would never write `.molly/routing.json`; the task for this page asks for a project's caps to be editable, so it writes `caps` there and nothing else, and only at or below the user's cap. That doc is amended to say so.
- **The project cannot widen anything else.** A repository cannot choose slot models (the slot file is the user's only), cannot set `auto`, `allow` or `warnAt`. The page writes only `caps` into a project's routing file.
- **No approval button.** A project's profile file that is not approved (or changed since) shows its state and the command to type, `/profiles trust <code>`, in a box. The contract has no method that writes a trust store, and a test checks that.
- **Files are edited as text.** Roles and routing are patched with `jsonc-parser`, so comments, formatting and every other key survive; clearing removes the key and the containers it leaves empty. A file that does not parse, is not a regular file, or is over 64 KB is refused whole, and the message says nothing was written. Writes go through a temporary file and a rename, behind a semaphore.
- **The answer after a write is the truth.** A role write waits (up to about a second) until the agents list shows the new model, because the config reloads on a file watcher; the view then shows the effective model, so a global write shadowed by a project file or an agent file reads as that, not as success.

## Who can write these files

The files behind this page decide which model a request goes to and what it may cost (`routing/settings.json`, `team/slots.json`), so an agent must not be able to change them. What stops an agent, in order, and where that stops:

- **The file tools are closed to the whole of `$MOLLY_HOME`**, whatever the sandbox mode. `edit`, `write`, `patch` and the generate tools all ask the `edit` permission, and the links plugin answers it with a deny before the sandbox or the agent's own rules see it (`LinksConfig.protectedStore`, used in `links.ts`). It used to cover only `links/`, `judge/` and `profiles/`; it now covers the whole directory, by the path as written, through a symlink (either end), with `~`, and for a relative path read from the directory the session is in after a `cd`. Nothing legitimate writes there through those tools: learn writes through its own plugin, the board and the settings pages through theirs, and the bench keeps its working copies in a temporary directory. A user who wants an agent to edit a file there has to do it by hand. Tests: `molly-home-guard.test.ts`.
- **With the sandbox on, a shell command cannot write there either**: `$MOLLY_HOME` is not among the writable folders (the worktree, the temp folder, the caches), and `$MOLLY_HOME/sandbox` is write-protected on top of that (classifier rule `protected-config`).
- **With the sandbox off, a shell command can.** `"mode": "off"` (or a class turned off) runs commands with the user's own rights, so `echo ... > ~/.molly/routing/settings.json` works, as does editing `~/.molly/sandbox/config.json` or `opencode.jsonc`. Closing the file tools does not change that, and this page does not try to: turning the sandbox off is the one switch that hands the user's files to a command, and it is the user's to make, with a warning, from Settings → Safety. The classifier's rules still ask about some of these writes, but they are not a guarantee.
- **The RPC posture is the one of `molly.settings`.** `molly.models` is served to the window the user is in and writes only the files named above. It is not a tool, so no agent can call it as one. A shell command that reaches the server API by other means (`opencode api ...`, where the sandbox lets it onto the network) is as trusted here as it is for `molly.settings`: only the slash-command endpoint is closed to agents. A project's own `.molly/routing.json` stays writable by the file tools, as part of the repository, and can only lower a cap (the engines apply `min`).

## New behavior in the Team plugin

Slots had no storage: `TeamModels.defaults` was a constant. `$MOLLY_HOME/team/slots.json` (`{ "fast": "claude-agent/haiku" }`, read by `TeamSlots` on every spawn and every Team read) now sits before the defaults. It is used only while that model is available, like a default, so a provider that went away costs a role nothing, and the advisor stays unavailable rather than inheriting when neither the choice nor a default is connected. `agents.<role>.model` still wins over a slot. See `team.md`.

## Known limits

- The session cap shows no current usage: a session is counted while it runs, and the page is not tied to one (day and month show the ledger).
- The cheap model's line does not say whether a per-kind route (`routes.*`), a kind switched off, or the same-provider rule changes where a title goes; it shows the cheap model only. See `routing-and-spend.md`.
- A role whose model comes from an agent file or another config source reads "Another config source".
- The profile list is a projection built into `molly.models` from the same `ProfileConfig.describe` the `molly.profiles` RPC uses, so the app needs no dependency on `plugin-team`.

## Not on this page

- The upstream Models tab (which models show in the pickers, the title model) is no longer reachable from the Quiet settings screen: Quiet owns the `models` tab. It stays in the pop-out settings window. The title model is `agents.title.model` and can still be set in config; a `title` route in the routing file is not editable here (it takes the cheap model unless `routes.title` is set).
- Raising a cap once stays on its card in the session.
- Russian strings: English keys only (`quiet.models.*`).

## Testing it

- `packages/app/src/quiet/settings/models-view.test.ts`: the view models (roles, slots, billing note, caps, cap input, profiles, trust command).
- `packages/core/test/plugin/molly/models-config.test.ts`: the file edits. `models-rpc.test.ts`: the real plugin host, global against project, a project never widening a cap, files left as they were.
- `packages/plugin-team/src/slots.test.ts`: the slot file and the choice in `TeamModels`.
- The Lab page `quiet-settings-models` (`src/quiet/settings-models.lab.tsx`), with `data-quiet` keys on every block, is checked for behavior by `quiet-fidelity/behavior.mjs` and pictured by `quiet-fidelity/shots.mjs`:

```bash
LAB_URL=http://127.0.0.1:6417 node quiet-fidelity/shots.mjs quiet-settings-models--models
```
