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
  `opencode`. When Claude calls a tool, Molly holds the call and runs it like any other model's tool call, so Molly's
  sandbox, permission prompts and judge apply exactly as they do for every other model. Nothing runs inside Claude Code
  outside that path.
- Claude Code's own settings, CLAUDE.md files, hooks, skills, auto memory and auto compaction are turned off. Molly has
  its own versions.
- Molly never signs you in. `Connect` in Settings only records that you chose this login. You sign in with
  `claude auth login` in your own terminal, and the connect screen shows that command with a copy button and a
  "Check again" button. If `claude` is missing or signed out, the screen says so and shows the same command.

### What Claude sees (Molly's prompts)

Claude Code replaces OpenCode's first system part with its own prompt. Molly's `base.md` is written into exactly that
part, so on this provider it is dropped. It is also a whole agent prompt, with its own identity, tool-usage rules and
tool names, and Claude sees the tools as `mcp__opencode__*`, so stacking it on Claude Code's prompt would give two
identities and duplicated or contradicting tool guidance. Molly therefore gives this provider a short overlay instead,
`packages/core/src/plugin/molly/prompts/claude-agent.md` (about 2 KB, under a tenth of `base.md`):

| Piece | Reaches Claude? | How |
|---|---|---|
| Claude Code's own prompt (`claude_code` preset) | yes | Stays. This is ordinary Claude Code usage, tuned for its tools. |
| `claude-agent.md` overlay | yes | Appended right after the one-line runtime note. It says Claude runs inside Molly, Molly's house style for talking to the user, how approval cards and the sandbox behave, and how Molly's roles and `subagent` delegation work. It does not rename the identity, restate tool rules or repeat Claude Code's own guidance. Same text for a chat and its compaction and generate branches (they share one prompt cache), whichever agent runs. |
| `base.md` | no | See above. |
| A role's own text (Molly roles use `instructions`) | yes | Forwarded with the other instruction sources, except the date and environment, which Claude Code writes itself. |
| An agent that has its own `system` | yes, as its role | Sent as "Agent role", as upstream does. |
| Tool descriptions from `tools.md` | yes | The MCP tool descriptions are built from the same tool list Molly edits. |
| `compaction.md` | no | Claude Code's own compaction behavior is left alone; a compaction branch keeps the chat's system prompt for the cache and the task arrives as user input. |

`MOLLY_PROMPT=0` switches the overlay off here as it switches Molly's prompts off everywhere.

The overlay was written fresh, not trimmed from any vendor prompt. `overlap.py` from the clean-room kit
(`ccd-prompts/cleanroom/`) found 0 shared 8-word sequences between it and the vendor originals.

## One account only

Upstream can rotate a refused chat through several `configDir` folders (`claude/accounts.ts`). Molly does not. Moving
between accounts to get around a usage limit is not ordinary individual use of a subscription.

- `ClaudeQueryOptions.accountDirs` keeps the first folder of `configDir` only (or the default login when none is set).
  Molly's call sites (`aisdk.ts`, `provider.ts`) use it; upstream's `configDirs` and `accounts.ts` are untouched, so
  merging upstream stays cheap.
- With a list of folders configured, Molly uses the first and ignores the rest. It logs a warning once per list, and
  Settings → Providers shows "Molly uses one Claude account: <first folder>" on the Claude Agent row. A usage limit is
  shown as the limit error it is. Wait for the reset or switch the model.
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
2. Upstream sets `CLAUDE_CODE_ENTRYPOINT=opencode` (`claude/query-options.ts`). Its comment says the SDK's default
   label, `sdk-ts`, uses the 5-hour plan limit about 1.8 times faster, and that the override avoids that. So the
   program reports a different entrypoint than the SDK's default, and that changes how its usage is counted against the
   plan. It is an environment variable for the official program, not a header Molly writes. Molly has not changed it. The
   decision whether to keep it is the maintainer's and is open.

## Where it shows up

- **Who pays, only when it is true.** The server works out the billing from the login check and the environment
  (`claude/billing.ts`) and puts it in the integration's metadata. The UI shows "Runs on your Claude subscription" only
  when Anthropic's own login is in use and nothing else is set. If `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or
  `ANTHROPIC_BASE_URL` is in the shell, or an `apiKey`, `authToken` or `baseURL` is in the provider or model settings, or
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

Unit tests (packages/core): `bun run test test/plugin/provider/claude-agent test/plugin/molly/prompt.test.ts`.
Typecheck: `bun typecheck` in `packages/core` and `packages/app`.

Live runs, 2026-12-03, from source on the maintainer's own signed-in `claude` (2.1.334), in private data directories,
each approved in chat. The first ran on an earlier variant that appended the whole `base.md`; the second on the overlay
variant described above.

1. `opencode auth login claude-agent --method claude-login` only recorded the choice. No token was asked for or shown.
2. With a server running, the provider listed 13 models from the real login (`claude-agent/haiku`, `sonnet`, `opus`,
   `fable` and dated ids).
3. One prompt each, "Reply with exactly the word OK and nothing else.", on `claude-agent/haiku`. Both answered `OK`
   with cost 0 (the subscription pays) and 2 input, 4 output tokens:

   | Variant | Cache write | Cache read |
   |---|---|---|
   | whole `base.md` appended | 64,564 | 0 |
   | `claude-agent.md` overlay | 50,432 | 5,749 |

The cache write is the whole first request: Claude Code's own prompt, Molly's text, the instructions and the `opencode`
MCP tool list. It is paid once per chat and then read from the cache, but it is large, so expect a short chat on the
subscription to use more of the plan than the visible text suggests. The overlay saved roughly 8k tokens on the first
request. The run does not show the model's behavior beyond answering; the overlay's effect on style is not measured.

Not run: the packaged desktop app and a screenshot of the session view. A live run needs the user's approval each time,
because it spends subscription usage.
