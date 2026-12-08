# Claude Agent: Molly on your Claude subscription

Molly can run its models through the `claude` program you installed yourself, signed in with your own Claude plan. The
UI says it plainly, **Runs on your Claude subscription**, when that is true, and **Uses an API key, not your
subscription** when a key, token or endpoint makes `claude` bill an API account (see "Where it shows up").

This is not a Molly feature built from scratch. It is the `claude-agent` provider that upstream OpenCode ships
(`packages/core/src/plugin/provider/claude-agent/`, upstream PR anomalyco/opencode#58782, design in
`specs/v2/claude-agent-provider.md`). Molly adds three things on top: its own prompts reach Claude, the provider runs on
one account only, and the UI says where the usage goes.

## How it works

- Molly starts your installed `claude` (found on `PATH`, or set with `OPENCODE_CLAUDE_PATH`) through Anthropic's public
  Claude Agent SDK, once per chat. It never bundles, patches or replaces that program.
- Claude Code's own tools are off. Claude gets Molly's tools instead, through an in-process MCP server named
  `molly`. When Claude calls a tool, Molly holds the call and runs it like any other model's tool call, so Molly's
  sandbox, permission prompts and judge apply exactly as they do for every other model. Nothing runs inside Claude Code
  outside that path.
- Claude Code's own settings, CLAUDE.md files, hooks, skills, auto memory and auto compaction are turned off. Molly has
  its own versions.
- Molly never signs you in. `Connect` in Settings only records that you chose this login. You sign in with
  `claude auth login` in your own terminal, and the connect screen shows that command with a copy button and a
  "Check again" button. If `claude` is missing or signed out, the screen says so and shows the same command.

### What Claude sees (Molly's prompts)

A chat runs on Claude Code's own `claude_code` preset, and Molly's text is appended to it
(`{ type: "preset", preset: "claude_code", snapshot: false, append }`, `language-model/system-prompt.ts`).

Why the preset: from 0.3.0, which sent Molly's whole prompt as a custom prompt in place of the preset, the first turn
on a subscription failed with a 400 saying third-party apps draw from extra usage, not the plan. The last turn that
worked was on a build that still used the preset, with the same `claude` (2.1.334). So the custom prompt is the likely
reason the subscription counted Molly as a third-party app. This is an inference from those two runs; it has not been
checked with a live request since the change back.

Molly's base prompt is a list of blocks (`plugin/molly/prompt-blocks.ts`, texts in `prompts/base.md` and
`prompts/claude-code.md`). Each block has an id and a rule per base:

- Molly's own base (every other provider) gets every block of `base.md`, in order. The text is the same as before the
  split.
- On the preset, a block the preset already covers in its own words is left out: tone and answer length, how to take
  on a task and when to ask, writing and checking code, generic git rules, care before risky actions, tool habits,
  prompt injection, honesty, long sessions. What only Molly knows stays: the engine's names, where Molly's settings
  live, answers from Molly Docs, privacy, approval cards and the sandbox, Molly's tagged messages, helpers, the
  `wrap_up` card. A few blocks get their own text there instead of contradicting the preset: the identity (you work as
  Molly in the Molly app, on the Claude Code harness), where replies are shown (Molly's chat window), which tools
  stand in for the built-in ones (Molly's `mcp__molly__*`, since the session offers none of Claude Code's), when to
  open `update_plan`, the `wrap_up` route with Molly's rule on credits, the guards, and what belongs in notes that
  persist. `prompt-blocks.ts` says for each block why it is in or out. "Covered" was judged against what the preset
  is about, not against the exact text it renders with this session's options (no built-in tools), so a block tied
  to tools is kept or rewritten rather than dropped.
- The order is fixed by the list, so the same input always gives the same text and the prompt cache keeps working.

After Molly's blocks come the parts every provider gets: the model block, the skill listing, the user's own
instructions, project instruction files, MCP and reference instructions, and the role text. Claude Code writes the date
and the environment itself, so Molly's copies (`core/date`, `core/environment`) are taken out
(`provider/claude-agent/system-parts.ts`). That plugin also empties the stock base part, which the model optimizers fill
for Claude models; it is registered after them and before Molly's prompt plugin, which then writes its blocks there.
An agent with its own `system` keeps it, appended in the same place.

- `snapshot: false` rebuilds the prompt on every request, so an edited instruction file reaches a resumed chat.
- A compaction or generate branch sends its chat's prompt when this process has seen the chat, so the branch reuses
  the chat's prompt cache; its task arrives as user input. Titles and other standalone tasks run on the preset too, with
  a line that frames the request as a one-shot text task and then their own system text appended, so no request from
  Molly sends a custom prompt in place of the preset.
- Claude sees Molly's tools as `mcp__molly__*` (an in-process MCP server named `molly`). Claude Code cuts every MCP tool
  description at 2048 characters, so the `subagent` description is reordered for Claude: what it does, then one short
  line per role, then how it runs, then the rest (`tools/names.ts`).
- `MOLLY_PROMPT=0` leaves the preset with the instructions appended and no Molly blocks.

All of it is Molly's own text, written fresh, not trimmed from any vendor prompt.

## One account only

Upstream can rotate a refused chat through several `configDir` folders (`claude/accounts.ts`). Molly does not. Moving
between accounts to get around a usage limit is not ordinary individual use of a subscription.

- `ClaudeQueryOptions.accountDirs` keeps the first folder of `configDir` only (or the default login when none is set).
  Molly's call sites (`aisdk.ts`, `provider.ts`) use it; upstream's `configDirs` and `accounts.ts` are untouched, so
  merging upstream stays cheap.
- With a list of folders configured, Molly uses the first and ignores the rest. It logs a warning once per list, and
  Settings → Providers shows "Molly uses one Claude account: <first folder>" on the Claude Agent row. A usage limit is
  shown as the limit error it is. Wait for the reset or switch the model. How much of the window is left comes from the
  SDK's own `rate_limit_event` and shows in the model picker and in Settings → Usage (`usage-limits.md`).
- Every other place that picked a folder follows the same rule. Web search used to run on whichever folder was saved as
  the last one that worked (`ClaudeAccounts.LAST`), which a rotating build could leave pointing at a second account; it
  now always uses the first folder. The remaining `configDirs` call sites are upstream's own (`accounts.ts`, which
  Molly always hands a single folder, and `connectionEnv`, which already takes the first).
- Tests: `claude/single-account.test.ts` and "ClaudeAgentPlugin single account" in `plugin.test.ts`. The second one
  drives the real `aisdk` hook and fails if the rotation comes back.

## Compliance boundary

Anthropic's Claude Code legal page says subscription sign-in is for Claude's own apps, and that products built on the
Agent SDK should use API keys. Molly is a personal tool that is not distributed. This provider stays inside these rules
and must keep doing so:

- Molly never reads Claude Code's keychain entry, `~/.claude/.credentials*` or any OAuth token. A search of the provider
  for keychain, credentials and token reads finds none. It reads only Claude Code's own session transcripts under the
  config folder (to know whether a chat still exists or to fork one), never the login.
- No direct calls to `api.anthropic.com` with subscription credentials, no copied Claude Code headers, no proxy. Every
  model request is made by the `claude` program itself.
- No "Log in with Claude" in Molly's UI. The only sign-in is `claude auth login` in your terminal.
- `--bare` is never used (it requires an API key), and `CLAUDE_CODE_SIMPLE` is cleared because it skips OAuth.
- One account, no rotation (above).

Open points to look at again before anything is shared or sold:

1. If Molly is ever distributed, this provider must stay "bring your own installed Claude Code", or be revisited against
   Anthropic's current terms. A reviewer should read those terms again at that point.
2. Entry point label: decided (2026-12-03). Upstream sets `CLAUDE_CODE_ENTRYPOINT=opencode`
   (`claude/query-options.ts`) so that usage is counted differently from the SDK's default label, `sdk-ts`, which its
   comment says uses the 5-hour plan limit about 1.8 times faster. Molly does not relabel its traffic: it unsets the
   variable and lets the SDK report its default. The plan limit may run out sooner; that is the accepted cost. When
   merging upstream, keep this line as Molly's.

## Models

The list comes from Claude Code, not from Molly: the probe starts `claude` without a prompt and reads the models it reports
(`init.models`, the Agent SDK's `supportedModels()`; each `ModelInfo` has a `value`, a `displayName`, the effort levels and,
from Claude Code 2.1.197, a `resolvedModel`). Nothing in Molly's code names a model version. models.dev is only used for
prices, never for the list.

Claude Code lists a current model under its alias (`opus`, `sonnet`, `haiku`, `fable`) and says which version the alias
stands for in `resolvedModel` (`claude-opus-5-5`). Molly keeps the aliases as the rows, first, and adds each `resolvedModel`
after them as a model of its own, named "Opus 5.5 (claude-opus-5-5)", so `claude-opus-5-5`, `claude-sonnet-5-5`,
`claude-haiku-5-5` and `claude-fable-5-2` are IDs a config, a preset or a role can name, and the pickers show them. They are
rebuilt from what Claude reports on every check. When Claude Code moves an alias to the next version, the new
`resolvedModel` appears the same way and the row of the old one stays but is marked deprecated (out of the pickers, still
runnable), like any ID Claude stops listing. No change is needed here. With no `claude` installed or signed in the list is
empty, as before: a built-in list would offer models nobody can run.

## The environment Claude Agent runs in

Molly is often started from a process that is itself inside a Claude Code or Claude Desktop session (a terminal tab, a
script, a hook). The Claude Agent subprocess used to get a copy of that environment. `ClaudeQueryOptions.hostEnv`
(`claude/query-options.ts`) now builds it in this order: the shell's environment minus what is listed below, then the
provider's own settings (`connectionEnv`), then Molly's fixed settings (`ISOLATION_ENV`). The desktop app does the first
step for the service too (`dropHostSession` in `packages/desktop/src/shared/molly-identity.ts`, applied in
`applyMollyServiceEnv`), so a service started from the app does not carry the variables either, even before the server
filters them.

| Removed | Why |
|---|---|
| `CLAUDE_CODE_*` (session id, messaging token, entrypoint label, OAuth token, simple mode, effort level and the rest) | They describe another session. Passed on, the subprocess acts as it: reports to its messaging channel, takes its label, or runs on its login. Molly sets the `CLAUDE_CODE_*` values it needs itself (`ISOLATION_ENV`, `CLAUDE_CODE_EXTRA_BODY`), after this step. `CLAUDE_CODE_ENTRYPOINT` stays unset so the SDK reports its own label (see above). |
| `CLAUDE_AGENT_SDK_*` | The parent SDK's version and client app; the subprocess has its own. |
| `CLAUDECODE`, `CLAUDE_PID`, `CLAUDE_EFFORT` | Markers and settings of the enclosing Claude Code process. `CLAUDE_EFFORT` would override Molly's live effort settings. |
| `CLAUDE_PREVIEW_*` | Claude Desktop's preview server settings. |
| Gated: `ANTHROPIC_BASE_URL` and any other Anthropic `*_BASE_URL`, `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_CUSTOM_HEADERS`, `ANTHROPIC_UNIX_SOCKET`, `ANTHROPIC_FOUNDRY_*`, `ANTHROPIC_BEDROCK_*`, `ANTHROPIC_VERTEX_*`, `ANTHROPIC_AWS_*`, `AWS_BEARER_TOKEN_BEDROCK`, `CLAUDE_CODE_USE_*` (cloud switches) | They decide where the traffic goes and who is billed. A gateway, a key, a header or a socket set for another tool in the same shell takes Claude Agent off the subscription, or sends the login to someone else's endpoint, without anyone choosing it. They are removed unless the option below is on. The list lives in `ANTHROPIC_ENV`, `ANTHROPIC_ENV_PREFIXES` and `isAnthropicSetting` (`claude/query-options.ts`); one test per variable. |

Kept: `PATH`, `HOME` and the rest of the user's shell, `CLAUDE_CONFIG_DIR` (the user's own choice of login folder), and the
other `ANTHROPIC_*` variables that do not route or bill, such as `ANTHROPIC_MODEL`.

**`CLAUDE_CODE_OAUTH_TOKEN`** (what `claude setup-token` produces) is a `CLAUDE_CODE_*` variable, so it is always removed,
option or not. Settings → Providers says so when it is set: "setup-token from your environment is not used".

**Use my environment's Anthropic settings.** The provider option `useEnvironment: true` lets the gated variables through. It
is for someone who really runs Claude Code on an API key or a gateway. It never lets the session variables through. It has
no toggle in the UI on purpose: it changes who is billed. Set it in the **global** config, `~/.config/molly/opencode.json`:

```json
{ "providers": { "claude-agent": { "settings": { "useEnvironment": true } } } }
```

**A repository cannot set it.** For the provider `claude-agent`, `baseURL`, `apiKey`, `authToken`, `useEnvironment` and
`headers`/`body` (on the provider and on its models, variants included) are read only from the user's own config: the
global config dir, the explicit file, the content variable and the personal overlay. In a project's `opencode.json` or
`.opencode/` they are dropped (`ConfigProjectGuard`, `config/project-guard.ts`; one warning in the log per file) and
Settings → Providers names them: "A project config sets baseURL; Molly ignores it. Put it in ~/.config/molly/opencode.json."
`configDir` is not guarded: it picks a login folder, not an endpoint. Only `claude-agent` is guarded, not every provider.
Test: `test/config/project-guard.test.ts` (a hostile project config).

**The warning.** When the shell Molly runs in sets any of those variables, Settings → Providers (the Claude Agent setup
screen) says so by name, never by value (`envNames` in the integration's metadata):

- option off: "Your environment sets ANTHROPIC_BASE_URL: Molly does not pass it to Claude Agent, so it runs on your
  subscription." and how to turn the option on (names the config file);
- option on: "Your environment sets ANTHROPIC_BASE_URL / ANTHROPIC_API_KEY: Claude Agent will not use your subscription."
  (the billing label says API too).

The billing label, the cost of models (`priceSource`) and the warning follow the same rule: a shell variable counts only
when it reaches Claude.

Tests: `claude/host-env.test.ts`, and "ClaudeAgentPlugin provider config" and "billing and account note" in
`plugin.test.ts`; the desktop side in `packages/desktop/src/main/identity.test.ts`.

## Where it shows up

- **Who pays, only when it is true.** The server works out the billing from the login check and the environment
  (`claude/billing.ts`) and puts it in the integration's metadata. The UI shows "Runs on your Claude subscription" only
  when Anthropic's own login is in use and nothing else is set. If `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or
  `ANTHROPIC_BASE_URL` is in the shell and the option `useEnvironment` passes it on (otherwise it is ignored and only
  warned about, see "The environment Claude Agent runs in"), or an `apiKey`, `authToken` or `baseURL` is in the provider or model settings, or
  the login check reports a key source or a cloud or gateway backend, `claude` bills that API account instead, and the UI
  says "Uses an API key, not your subscription". Before the first login check it says nothing about who pays, unless the
  shell or settings already name a key.
- **Settings → Providers**: that label as a badge on the connected Claude Agent row, plus the one-account note when a
  list of folders was set.
- **Connect a provider**: the same label next to Claude Agent in the list once known. The setup screen says Molly drives
  the Claude Code you installed and never sees your login, adds the billing line and the one-account note when they apply,
  shows `claude auth login` with a copy button, and checks again on request. The sign-in problem the server finds ("not
  installed", "not logged in") is shown on that screen as a card.
- **Model pickers**: Claude Agent models appear under the "Claude Agent" provider once it is connected.
- **Kanban cards and team roles** have no executor picker in this build. A role's model comes from the model profiles
  and from `agents.<role>.model` in the Molly config; point a role at a `claude-agent/<model>` to run it on your
  subscription (or on the API account, if the label says so). A card-level picker belongs with the model-profiles UI,
  not here.

## Turn it off

Any of these, from lightest to heaviest:

- Settings → Providers: disconnect Claude Agent. Molly then stops offering its models and stops checking the login.
- Config: add `"disabled_providers": ["claude-agent"]` to the Molly config.
- Do not install Claude Code, or leave it signed out. The provider then only shows the "not installed / not logged in"
  card.

Nothing else is left behind: Molly stores no Claude credentials, only the model list and per-chat session ids under the
provider's own storage.

## Verification

Unit tests (packages/core): `bun run test test/plugin/provider/claude-agent test/plugin/molly/prompt.test.ts
test/plugin/molly/prompt-blocks.test.ts test/plugin/molly/prompt-layers.test.ts`. `prompt-layers.test.ts` snapshots the
whole system prompt OpenRouter gets and the text Claude Agent appends to the preset, and `MOLLY_PROMPT_DUMP=<dir>` writes
them out with the tool descriptions for reading.
Typecheck: `bun typecheck` in `packages/core` and `packages/app`.

Live runs, 2026-12-03, from source on the maintainer's own signed-in `claude` (2.1.334), in private data directories,
each approved in chat. Both ran on Claude Code's preset: the first appended the whole `base.md`, the second a short
overlay (since replaced by the blocks above). The block variant has not had a live run yet.

1. `opencode auth login claude-agent --method claude-login` only recorded the choice. No token was asked for or shown.
2. With a server running, the provider listed 13 models from the real login (`claude-agent/haiku`, `sonnet`, `opus`,
   `fable` and dated ids).
3. One prompt each, "Reply with exactly the word OK and nothing else.", on `claude-agent/haiku`. Both answered `OK`
   with cost 0 (the subscription pays) and 2 input, 4 output tokens:

   | Variant | Cache write | Cache read |
   |---|---|---|
   | preset + whole `base.md` appended | 64,564 | 0 |
   | preset + short overlay (removed) | 50,432 | 5,749 |

The cache write is the whole first request: then Claude Code's own prompt, Molly's text, the instructions and the MCP
tool list. It is paid once per chat and then read from the cache, but it is large, so expect a short chat on the
subscription to use more of the plan than the visible text suggests. The overlay saved roughly 8k tokens on the first
request. The run does not show the model's behavior beyond answering; the overlay's effect on style is not measured.

Not run: the packaged desktop app and a screenshot of the session view. A live run needs the user's approval each time,
because it spends subscription usage.
