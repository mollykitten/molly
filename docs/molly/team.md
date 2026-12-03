# Team: the brain, the roles and the advisor

molly's Mixture of Agents mode is built in. A primary agent, `molly` (the brain), plans, delegates and accepts results. Under it work five roles, `scout`, `researcher`, `implementer`, `verifier` and `code-reviewer`, and an `advisor` that only the brain can ask. They are ordinary OpenCode agents defined by molly itself, so molly does not need anything from a user's personal OpenCode setup. (Upstream's own config, such as agent files under `~/.config/opencode/agents`, still applies and can override a role; see "Overriding a role".)

Code: `packages/plugin-team` (server plugin `molly.team`), `packages/gui-plugins/src/team` (the Team section), tests in `packages/plugin-team/src/*.test.ts` and `packages/core/test/plugin/team.test.ts`.

## Roles

| Agent | Mode | Model slot | What it may do |
|---|---|---|---|
| `molly` | primary | the model you picked for the session | everything; may ask the user (`question`) and call any role |
| `scout` | subagent | `fast` | read, grep, glob, read-only shell (`rg`, `git log`, `git diff`, ...) |
| `researcher` | subagent | `fast` | the same plus web fetch and search, read-only `gh`/`glab`; every other tool asks first |
| `implementer` | subagent | `standard` | edit and shell; `git commit`, `git push`, `git reset --hard`, `rm -rf` ask first |
| `verifier` | subagent | `standard` | read and any shell; no edit tools; other tools ask first. Not read-only: its shell can write |
| `code-reviewer` | subagent | `standard` | read and read-only shell; any other shell command asks; no edits |
| `advisor` | subagent | `advisor` | read and read-only shell; no edits |

"Read-only shell" means a short allow list (`rg`, `grep`, `ls`, `wc`, `head`, `tail`, `find`, read-only `git` commands, and for the researcher `gh pr view` and similar), and at the very end of every read-only role's rules a block of denies for the forms that still write or run something: any redirect (`>`, `>>`; the shell tool hands a command with a redirect to the rules as one whole-line resource, which an allow like `gh pr view *` would match, hence the deny comes last), `find -delete/-exec/-fprint`, `git --output`, `rg --pre`. The shell tool settles each command of a chained line separately, so `rg x; rm -rf y` and `rg x | tee f` are stopped by the second command. The read-only roles are `scout`, `researcher`, `code-reviewer` and `advisor`. The verifier has an unrestricted shell (it must run builds and tests), so it is not promised read-only: it has no edit tool, but its shell can write files.

Every team role except the implementer asks before reading outside the project (`external_directory`).

### The hard layer

Config appends to every agent's rules after molly's: first the global `permissions` (any config layer, and the v1 `permission:` migration), then the agent's own `agents.<role>.permissions` or agent file. Last match wins, so a global `allow` would silently reopen a scout's shell. A second plugin (`molly.team.guard`) therefore runs after the config agent plugin and, for the four read-only roles, puts the role's rules back after the global ones and keeps the user's global `deny` rules after those. An explicit `agents.<role>.permissions` stays last and wins: that is a deliberate choice, and it is logged once as a warning. A child session of a read-only role also does not inherit its parent's session-level allow rules (`session.permissions`, which are evaluated after the agent's rules): on its first prompt only the `deny` rules of the parent's session survive.

Only `molly` may call `subagent` or `question`; every role has both denied. Roles run one level below the brain (`experimental.subagent_depth` defaults to 1). A role's `description` (see `packages/plugin-team/src/roles.ts`) is what the brain reads in the `subagent` tool's list of available agents, so it is the routing rule.

A role's prompt is added to the base prompt (the agent `instructions` field), never substituted for it. The harness rules about `<background-result>` and `<system-update>` therefore stay intact for every agent, the brain included. If you replace a role's prompt with `system` in config, those rules are yours to copy.

## Model slots

A role asks for a slot, not for a model. Defaults, in order of preference (`packages/plugin-team/src/models.ts`):

| Slot | Default |
|---|---|
| `fast` | `anthropic/claude-haiku-5-5` |
| `standard` | `anthropic/claude-sonnet-5-5` |
| `advisor` | `openrouter/moonshotai/kimi-k3.1-pro` (OpenRouter's catalog id, checked against its public `/api/v1/models`), then `moonshotai/kimi-k3.1-pro`, then `lutheos/kimi-k3.1-pro-abliterated` |

The user can put a model of their own before these, per slot, in `$MOLLY_HOME/team/slots.json` (`{ "fast": "claude-agent/haiku" }`; Settings → Models writes it, see `models-settings.md`). It is the user's file only and is used under the same rule as a default: only while that model is available. `agents.<role>.model` in config wins over both.

A default is used only when that model is available in the project. Otherwise the role runs on the model of the session that started it, so a fresh install without those providers still works. The choice is made when the brain spawns the role (a `tool.execute.before` hook on `subagent`), and never overrides a model named in the call or set in config. A follow-up to an existing child of the same role keeps that child's model; a follow-up that switches the child to another role gives it that role's default.

The advisor is the exception: it never falls back to the brain's model, because a second opinion from the same model is no second opinion. With no model in `agents.advisor.model` and none of the defaults connected, a call to the advisor is refused with an error the brain reads ("The advisor is unavailable ... decide yourself"), one warning is logged, and the Team section shows "Unavailable: no model" for it.

## Overriding a role

Any `agents.<role>` entry in project or global molly config (and any agent file with that name) wins over the built-in. The user's rules are appended after the role's, and the last matching rule wins, so an override opens or closes exactly what it names.

```jsonc
{
  "agents": {
    // another model for the scout
    "scout": { "model": "openai/gpt-5.5-mini" },
    // let the reviewer edit files under tests/ only
    "code-reviewer": {
      "permissions": [{ "action": "edit", "resource": "tests/*", "effect": "allow" }]
    },
    // let the researcher use one connected tool without asking
    "researcher": {
      "permissions": [{ "action": "context7_*", "resource": "*", "effect": "allow" }]
    },
    // switch a role off
    "advisor": { "disabled": true }
  },
  // start new sessions as the brain
  "default_agent": "molly"
}
```

`default_agent` is not set by molly: the brain exists, but a new session still starts as `build` until you set it. That is deliberate, so installing molly does not change what existing sessions do.

If you already have `~/.config/opencode/agents/scout.md` and similar, they override the built-ins of the same name field by field (the file body replaces the prompt). Delete them to get molly's roles. Your old `consultant` is a different id from `advisor`; both can coexist, and the brain sees both in its subagent list.

## The report contract

Every role ends with a report whose first line is the verdict:

```
done                      or   done: <one-sentence outcome>
partial: <what is not done>
stop: <the one question you need answered>
```

After that line come the evidence (`path:line` facts, changed files, command results), then what is left. The contract text is appended to each role's instructions (`ReportContract.instructions`), and `ReportContract.parse` reads a report back: it returns the verdict, the note and the detail, or `undefined` when the first line breaks the contract. `parseBackgroundResult` and `reportOf` do the same for a whole `<background-result>` message. The Team data uses it to show each run's verdict.

Roles use these words for their domain outcome after the verdict: the verifier says `PASS`, `FAIL: <what>` or `NOT VERIFIED: <why>`; the reviewer says `done: clean` or `done: N findings (M critical)`.

## The brain

`molly`'s instructions (`TeamPrompts.brain`) say how to choose between doing a thing and delegating it, what a self-contained brief contains, how to read results, and when to call the advisor:

- an architecture fork with real trade-offs;
- heavy engineering (concurrency, performance, security, protocols, hard migrations);
- a bug that survived two or three hypotheses;
- before declaring a large task done.

The advisor answers the brain silently. It has no `question` tool and no way to start anyone, and its result is a `<background-result>` message the brain receives. The brain takes it as advice, not as an order. When the brain cannot decide even with the advice, it asks the user through the existing `question` tool, one question with concrete options and the advice and evidence in a line each. There is no card, command or control that lets the user talk to the advisor.

## Team data for the GUI

The `molly.team` RPC (`packages/plugin-team/src/rpc.ts`, id `molly.team`):

- `state({ sessionID })` (typed error `notFound` for an unknown session) returns `Team.State` for a session of the brain: one row per role with `state` (`idle`, `running`, `done`, `failed`), `model`, `modelSource` (`config`, `default`, `inherited` or `none`) and `available` (false for the advisor with no model), the number of `runs`, `cost` and `tokens`, and each run (title, state, model, verdict and note, cost, tokens). It also has the advisor's `calls`, `state`, `cost` and `runs`, and a session `total`.
- event `changed({ sessionID })` is published when a child of that session starts, ends or spends, so a client re-reads instead of polling.

A role's state is `running` while any run is; otherwise it follows its newest finished run (a later success clears an earlier failure); a role never called is `idle`. State, cost and tokens come straight from the child sessions (`parentID`, `time.busy`/`time.idle`, `outcome`, `cost`, `tokens`), and the verdict from each child's last message. No core change was needed for this.

The brain's children are read page by page to the end of the list. Each run keeps the role it was spawned as (stored when the `subagent` call completes), so a later follow-up that switches the child to another agent does not move its history. Verdicts are read from a child's last message once per change of that child (cached by session id and update time).

Advisor calls are counted as advisor child sessions: a follow-up the brain sends to the same advisor session is not counted again, though its cost is.

## The Team section

`packages/gui-plugins/src/team` is a side-panel tab ("Team") in the Quiet style: plain text and hairlines, a state is a circle icon plus a word, no chips. It lists the brain, the roles with model, state, runs and cost (each run under its role with its verdict), the advisor as state and spend only, and the session spend. It reads the RPC and re-reads on `changed`.

`molly-quiet`'s inspector component is not merged here, so this is a standalone section. `panel.tsx` takes a mounted session and a change counter and renders a column; the Quiet inspector can adopt it as its Team body without changes to the data.

Not verified visually: the section type-checks, lints (`bun run lint:changed`) and its pure helpers are tested, but it was not opened in the running app.

## Tests

- `packages/plugin-team/src`: report contract parsing, model slots, role definitions, Team state building (`bun test` in the package).
- `packages/core/test/plugin/team.test.ts`: real agent and config plugins resolve the roles; config loading and overrides; permission enforcement per role (rules, and that the model is never shown an edit tool); a global allow-all, a global shell allow and a v1 `permission:` block cannot reopen a read-only role, nor can an inherited session allow; redirects on `gh pr view` and `glab mr view`; a scripted session with a mock model in which the brain starts `scout` and `implementer` in one step, the test holds the model so both roles are in flight at once, reads the Team data mid-run (both `running`), releases, and reads it again (both `done`, with verdicts, tokens and cost); an advisor call; slot defaults, a config model and the inherited model reaching the spawned child. No paid models.

## Limits and open decisions

- molly does not make `molly` the default agent (see above).
- `researcher`, `verifier` and the reviewer ask before using tools they do not know (MCP tools), because molly cannot list a user's connected tools. Allow the ones you trust in config.
- Global instruction files (`~/.claude/CLAUDE.md` through `instructions`) reach every agent, roles included; a global "you are the brain, delegate" rule would also reach the scout. Keep the brain's role in `molly`, not in a global file.
- Core was touched in one place only: `packages/core/src/plugin/internal.ts` registers two plugins (the team plugin before the config agent plugin, so config overrides apply, and the guard after it), plus the workspace dependency in `packages/core/package.json`.
- `plugin-team` is private, like the other molly packages: molly does not publish core to npm, and the publish script is untouched.
