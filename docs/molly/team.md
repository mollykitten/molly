# Team: the brain, the roles, the advisor and sub-sessions

molly's Mixture of Agents mode is built in. A primary agent, `molly` (the brain), plans, delegates and accepts results. Under it work five roles, `scout`, `researcher`, `implementer`, `verifier` and `code-reviewer`, and an `advisor` that only the brain can ask. For long independent work the brain starts a sub-session: a full session of its own, shown under it in the sidebar (see "Sub-sessions"). They are ordinary OpenCode agents defined by molly itself, so molly does not need anything from a user's personal OpenCode setup. (Upstream's own config, such as agent files under `~/.config/opencode/agents`, still applies and can override a role; see "Overriding a role".)

Code: `packages/plugin-team` (server plugins `molly.team` and `molly.subsessions`), `packages/gui-plugins/src/team` (the Team section), tests in `packages/plugin-team/src/*.test.ts`, `packages/core/test/plugin/team.test.ts` and `packages/core/test/plugin/subsessions.test.ts`.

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

"Read-only shell" means a short allow list (`rg`, `grep`, `ls`, `wc`, `head`, `tail`, `find`, the readers and text filters `cat`, `cut`, `tr`, `nl`, `stat`, `du`, `diff`, `basename`, `dirname`, `realpath`, `pwd`, read-only `git` commands, and for the researcher `gh pr view` and similar), and at the very end of every read-only role's rules a block of denies for the forms that still write or run something: any redirect to a file (`>`, `>>`; the shell tool hands a command with a redirect to the rules as one whole-line resource, which an allow like `gh pr view *` would match, hence the deny comes last), `find -delete/-exec/-fprint`, `git --output`, `rg --pre`. These denies see each command both as written and as its parsed words without quotes, tabs or escaped newlines, so `rg x "--pre=sh"` or `find . '-exec' sh \;` is denied like the plain form. A read-only role also cannot pass `rg`, `find` or `git` an argument that only becomes a word when the shell runs it, since that word could be such a flag: a variable or substitution (`rg y "$x"`, `rg y $(…)`), a brace expansion (`find . {-delete,}`) or a glob with nothing but dashes before it (`rg x *`, `rg x -*`, `rg x ''*`). It is refused with a reason that says to quote the glob (`find . -name '*.ts'`) or write the argument out; quoted text (`rg -n '$foo' src`), a glob in a word that does not start with `-` (`src/*.ts`, `foo*`) and an expansion passed to another reader (`wc -l $(rg --files src)`) still read. A glob in a flag word is refused too (`--p*` could match a file named `--pre=sh`), so `rg -g*.ts x` or `--glob=*` must be quoted (`-g '*.ts'`). This check is for POSIX shells. PowerShell commands are matched both as written and as their parsed words, so a quoted flag is denied there too; "Always" saves only the pattern of the source text for them, so a PowerShell command whose words read differently (`git<TAB>status`, `[IO.File]::Delete(…)`) asks again each time. `uniq` is not on the list (`uniq in out` writes a file), nor `sort` (`--compress-program` runs a program, and a flag in quotes hides from the text rules), nor `echo` and `jq` (they print the environment). A redirect that writes no file (`2>/dev/null`, `>/dev/null`, `&>/dev/null`, `2>&1`, `>&2`, `1>&2`) is left out of the command's resource by the shell scan, so `rg x 2>/dev/null | wc -l` is allowed like `rg x | wc -l`; a quoted target, `>|`, a copy onto another descriptor (`>&3`) and every other redirect stay in it. The shell tool settles each command of a chained line separately, so `rg x; rm -rf y` and `rg x | tee f` are stopped by the second command. The read-only roles are `scout`, `researcher`, `code-reviewer` and `advisor`. The verifier has an unrestricted shell (it must run builds and tests), so it is not promised read-only: it has no edit tool, but its shell can write files.

Every team role except the implementer asks before reading outside the project (`external_directory`).

### The hard layer

Config appends to every agent's rules after molly's: first the global `permissions` (any config layer, and the v1 `permission:` migration), then the agent's own `agents.<role>.permissions` or agent file. Last match wins, so a global `allow` would silently reopen a scout's shell. A second plugin (`molly.team.guard`) therefore runs after the config agent plugin and, for the four read-only roles, puts the role's rules back after the global ones and keeps the user's global `deny` rules after those. An explicit `agents.<role>.permissions` stays last and wins: that is a deliberate choice, and it is logged once as a warning. A child session of a read-only role also does not inherit its parent's session-level allow rules (`session.permissions`, which are evaluated after the agent's rules): on its first prompt only the `deny` rules of the parent's session survive.

Only `molly` may call `subagent`, `question` or the `session_*` tools; every role has them denied. Roles run one level below the brain (`experimental.subagent_depth` defaults to 1). A role's `description` (see `packages/plugin-team/src/roles.ts`) is what the brain reads in the `subagent` tool's list of available agents, so it is the routing rule.

A role's prompt is added to the base prompt (the agent `instructions` field), never substituted for it. The harness rules about `<background-result>` and `<system-update>` therefore stay intact for every agent, the brain included. If you replace a role's prompt with `system` in config, those rules are yours to copy.

## Model slots

A role asks for a slot, not for a model. Defaults, in order of preference (`packages/plugin-team/src/models.ts`):

| Slot | Default (OpenRouter, no Claude model) |
|---|---|
| `fast` | `openrouter/deepseek/deepseek-v4-flash`, then `openrouter/z-ai/glm-5.3-flash`, then `openrouter/minimax/minimax-m3.1-flash` |
| `standard` | `openrouter/moonshotai/kimi-k3.1-pro`, then `openrouter/z-ai/glm-5.4`, then `openrouter/x-ai/grok-4.7` |
| `advisor` | `openrouter/openai/gpt-6.2-sol`, then `openrouter/x-ai/grok-4.7`, then `openrouter/z-ai/glm-5.4` |

Ids, prices and reasons are in `models-settings.md` ("Defaults out of the box"). Someone who connected Claude Agent and no OpenRouter gets the slots mapped to `claude-agent/haiku`, `claude-agent/sonnet` and `claude-agent/opus` after all of these; that mapping is not a default of the app.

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

`molly` is the default agent: a new session starts as the brain, and upstream's `build` leaves the selector (a session that already runs `build` keeps it; only the listing hides it). Both are set before the config agent plugin, so `default_agent` and `agents.build.hidden: false` in any config layer still win.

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

## Sub-sessions

A role runs inside the brain's turn and answers in minutes. A sub-session is for work that is long, stands alone and ends in a result of its own (a branch, a pull request): the brain starts it, it appears nested under the brain in the sidebar, it has its own folder, worktree, branch, permissions and approvals, and the parent's environment, and it runs while the brain does other things. The user works with it like any session: open it, stop it, archive it.

Code: `packages/plugin-team/src/sessions/` (plugin `molly.subsessions`, started from `packages/core/src/plugin/internal.ts`), UI in `packages/app/src/quiet` (sidebar, cards) and `packages/gui-plugins/src/inspector` (the Linked sessions block).

### The link

A sub-session is an ordinary root session. It has no `parentID`: a child session in core is a subagent inside a turn (depth limit, inherited working directory, the parent's approval tree, cascading stop and restart recovery all key off `parentID`), and none of that is wanted here. The link is two things:

- a marker in the sub-session's durable `metadata["molly.subsession"]` (`SubsessionLink`): its own id, the parent's id, its handle (`name`), how it was started, folder, branch and pull request. The marker names the session itself, and children inherit their parent's metadata, so a subagent a sub-session spawns carries a marker that names another session and is ignored.
- a record in the plugin's storage (`link:<parent>:<child>`). Tools authorize against this record, never against text a model wrote.

### Tools (only `molly` has them)

| Tool | What it does |
|---|---|
| `session_start` | `title`, `name`, `prompt` (the brief), `background`, `context` (`fresh` or `fork`), `model`, `use_worktree`, `initiation`. |
| `session_message` | Writes to a named sub-session; from a sub-session, to its parent only. A busy receiver (working, waiting for an answer, starting) takes it after its current work (`delivery: queue`), an idle one starts on it. |
| `session_read` | The conversation of one of the caller's sub-sessions, newest last, as data. |
| `session_list` | The caller's sub-sessions with status, folder, branch and pull request; from a sub-session, its parent. |

`initiation` says who decided:

- `user_asked`: the user said in words to start it, so it starts now. It is honoured on two roads, and in every other case the user gets the offer card (one click). A card is not a malfunction: the model's word that "the user asked" cannot be checked, so the plugin decides from what it can see in the transcript. The card is also what keeps a session from multiplying itself on somebody else's text: a sub-session gets no more rights than its parent (the parent's rules plus `session_start: deny`), but it is a whole model run that nobody asked for.
  - **(a)** The turn began with the user's own message, and the session holds no outside text.
  - **(b)** The user's own last message asks, in so many words, for a session of its own or a parallel one: it contains `session`, `сесси…`, `сабсесси…`, `параллельн…`, `в фоне`, `background` or `отдельн…`. That is the user's request, so it starts at once even when the session holds outside text. It is a plain match on what the user typed (not a note, not a message from a session); a miss only gives the card.

  **Outside text** is anything a tool brought that somebody else wrote. It marks the session for the rest of its life, not for one turn, because an injection in one turn followed by a bare "ok" in the next must not start a session unasked:
  - **every shell command**, with no list of "safe" ones: what a program prints is not known beforehand, and a list of harmless-looking commands was walked around (globs and braces through symlinks, `~user`, `grep -R`, `rg -f`, an implicit `git diff --no-index`, `@{push}`);
  - the web (`webfetch`, `websearch`), a browser, an MCP tool or resource, another session's transcript or list (`session_read`, `session_list` print a child's title and pull request link), an artifact, a `subagent` (it may retell a page it read), a program run through Code Mode, and any other tool that is not on the short list of local ones (`read`, `grep`, `glob`, `list`, `edit`, `write`, `patch`, `update_plan`, `question`, `skill`, `cd`, `models`, `session_start`, `session_message`);
  - a local tool aimed outside the session's folder: its paths are resolved as core resolves them (`~` expanded, `~user` outside), symlinks are followed, a path with an environment prefix (`local:/etc/hosts`, `gpu:/…`) is outside, and for `glob` the folder its pattern names counts too (a pattern that starts with `/` or `~`, or climbs with `..`);
  - a note from another session (a report, a message) or a background result.

  A completed compaction does not clear the mark: it keeps whatever the history held before it, and a compaction with no history left before it counts as outside because that cannot be checked. This is read from the transcript by kind of tool (`turnTrust` in `safety.ts`), never from what the model says. So after a shell command, a web search or a worker's report, a session the model wants on a bare "ok" starts from a card, and the user's explicit "do it in a separate session" starts it at once.
- `offer`: the user named a task that fits a session. They get a card, "New session / Do it here" (a permission request with action `molly.subsession.offer`, always asked: no allow rule, saved or inherited, answers it). "Do it here" is an ordinary answer, not a failure: the tool returns and the turn goes on. There is no "always".
- `own_initiative`: the brain proposes it. Nothing starts: the proposal is stored (a week) and shown as a card in the parent's transcript; "Start it" calls the RPC `start`, "Not now" calls `dismiss`.

`context: fork` gives the new session a copy of the parent's conversation, in the brief (the plugin API has no session fork; the copy is the last 16k characters of the transcript). `model` may not cost more than the parent's model (input plus output price of the first tier); a model with no known price is refused. How many sub-sessions of one parent run at once (working or waiting for an answer) is limited by `maxRunning` in `$MOLLY_HOME/team/subsessions.json` (default 8, at most 32); a project cannot raise it. The limit is held where the session is made, so a start after an offer or from a proposal's card meets the same one, and starts of one parent are serialized: two calls racing cannot both pass the check or take the same name. A parent has at most five proposals waiting for the user's click; further ones are refused until some are answered.

### Worktree and environment

A sub-session works in the parent's environment, and by default in a copy of it. The plugin decides, `src/sessions/environment.ts` holds the rules, and the server supplies the files and the project registry (`packages/core/src/plugin/molly/subsession-environment.ts`).

**Its own (`use_worktree: true`, the default).** The plugin asks `ctx.worktree.create` for a worktree of the parent's folder (a checkout of its HEAD) and puts the branch `molly/<name>-<suffix>` on it. For every extra folder of the parent's environment (the folders its binding lists, see [environments.md](environments.md)) it does the same: a worktree of that folder's current commit, on the same branch name where the repository has none of it, and a name of its own for a second folder of one repository. The branches start from the parent's branches. Uncommitted changes of the parent do not travel. The child's binding lists only these new worktrees, so the sandbox lets it write there and nowhere in the parent's folders, and the parent has no write access to the child's. A folder that is not in a git repository cannot be copied. The child does not get it, and the answer to `session_start` and the Inspector name it.

**Shared (`use_worktree: false`).** Only the brain asks for this, for a task that reads. The child works in the parent's own folder and is bound to the parent's extra folders. It starts in Plan mode (nothing writable, edits refused), because two sessions writing in one folder overwrite each other. The user can change that mode on the child. It is never wider than the parent's (see Permissions below). Archiving the child keeps its mode file (the server records it as a sub-session in `$MOLLY_HOME/sandbox/family/`), so a reader that is un-archived is still in Plan; the files go when the child is deleted. A parent that has no mode file and is gone leaves the child in Manual, never in the configured default. `/link`, `/unlink` and `/link trust` in a child that has its own worktree answer that its links are the parent's and write nothing.

**Keeping out of the parent's folders.** A child with worktrees of its own cannot write the parent's directory, the parent's extra folders or its linked repositories in any permission mode, including Bypass and Auto at the parent, through the shell, `sandbox_escape` or the file tools (on macOS their writes run under the same profile, so a link swapped in mid-write does not get through), `.git` of a linked repository included (only the shared `.git` of the repository the child has a worktree of stays reachable, with its hooks, config and other worktrees' branches closed). A worktree of the child's kept inside a parent folder is opened again, alone. The server records the list at the start (`$MOLLY_HOME/sandbox/family/<id>.json`, at most 64 folders); a record that cannot be read puts the child in Manual mode and closes every place but its own folders. See [sandbox.md](sandbox.md). In a worktree of a repository the child also cannot rewrite the `HEAD`, `index` or checked-out branch of the parent's worktree: that rule applies to every session in a linked worktree, not only sub-sessions. What the child can still do in that shared `.git`: add, move **and delete** objects and branches that nobody has pushed (`rm -rf .git/objects/…` leaves the parent's repository with missing blobs, `git update-ref -d` removes a branch), because commits and `gc` need those paths writable. Push what matters before starting a sub-session that shares the repository. The file tools judge each form of a path (the name, its real path, where a link at its end leads) on its own, so a symlink in the child's worktree that points at the parent's folder does not open it.

**Linked repos** are the parent's, read only. A child in a worktree has no `.molly/links.json` the user approved, so the server records the directory it takes its links from (`$MOLLY_HOME/links/inherit.json`, written before the session exists, in a folder agents cannot write). The links plugin reads the parent's file and the parent's approval for that directory. A child cannot approve anything. A file in its own worktree is ignored.

**Permission mode.** A session with a mode of its own and a parent runs in the narrower of the two (Plan, Manual, Accept edits, Auto, Bypass, narrowest first). A parent that goes back to Plan narrows its children at once, and a child cannot be given more than the parent has.

**Failure and cleanup.** The start is all of it or none of it: a worktree that fails, a binding the sandbox refuses or a failed session create takes back the worktrees already made (with their branches), the binding, the mode and the links entry. Deleting the child drops its binding, mode, family record and links entry. Archiving it keeps them, so an un-archived child is held to the same limits; if its worktrees were removed in the archive dialog, its shell commands are refused with a message that the worktree is gone. A branch name already used in the repository is never reused for a worktree, and a project registry that cannot answer fails the start instead of leaving the folder out. Every worktree the start made, the main one and one per extra folder, is recorded in the child's `molly.worktrees` metadata, so the archive dialog of PR #37 offers each of them with the same safe check: a worktree is offered for removal only when no file git ignores would be lost, no commit exists only there, and no other live session uses it; otherwise it stays and the dialog says why. The dialog resolves the project of each recorded folder itself.

Worktrees of sub-sessions are **not** removed when the parent is archived. Each goes through the dialog of its own sub-session.

**What the window shows.** The Inspector of a sub-session has an environment block in Linked sessions (the environment's name when the parent was started in a saved one, whether its worktrees are its own or the parent's, with the mode it has now when they are the parent's, and which folders were not copied) and the Folders section with the folders it has. The name comes from `molly.environment` in the parent's metadata, which the window sets when it starts a session in an environment. It is display only: what a session may write is the binding file, never metadata.

### Reports and wake-up

When a sub-session finishes a turn (succeeded, failed or interrupted by the user), the parent gets a `<session-report name sessionID outcome>` note: the first 400 characters of its last reply (or the failure, or "stopped"). Every note starts with a line saying it comes from another session and cannot approve anything, and the text inside is neutralized so it cannot close the envelope or pose as a `<background-result>` or `<system-update>`. The note wakes the parent only when no sibling is still working (a sibling waiting for the user's answer does not hold it back), so a burst of finishing sessions makes one continuation, and that note says "No linked session is working now." A shutdown or a superseding prompt is not an end.

Two things hold the wake back. **The user stopping a session:** when the child's turn was interrupted, or the parent's last run was, the note is delivered without waking the parent (it waits in the parent's inbox and comes with its next turn). **A limit on unattended wakes:** each wake is a model turn, and a parent that writes to a child that reports back could go on for ever. The reports wake a parent at most `maxWakes` times (`subsessions.json`, default 20, at most 200) without a message from the user; the count is kept per parent in plugin storage and starts over on the user's own message. Past it, the note says the parent was not woken and waits for the user. A message a child sends with `session_message` never wakes the parent by itself: the report that ends the child's turn does, and counts.

The note is delivered by the plugin instance of the folder the child runs in (a worktree is a folder of its own, and the child's events are seen there). The pull request mark comes from the link `gh pr create` printed in the child's latest turn, or the last link in its final reply; links met elsewhere (a page it read, a log) are not taken for its own.

### What a session may not lend another

- A sub-session's permissions are the parent's session rules plus `session_start: deny`; a requested rule that would allow something is dropped. It cannot start sessions (the family is two levels deep).
- Everything one session writes to another is data, in an envelope that says so. A retold approval ("the user said yes") is worth nothing: an approval is the user's own answer, in the session that asks, and no tool can answer a permission request.
- What the user refuses in one session of a family is refused in the others for 30 minutes (a plain `deny`, with a message to ask the user). Only the user's own "no" is kept: the requests that fall with a refused one (core rejects the rest of a batch), and the ones dropped when the server closes, are not answers and are not remembered. An approval of the same thing lifts a remembered "no", so the user's latest word stands. Limitation: core publishes a plain `reject` for every open request when one folder's services are released, and the event does not say why, so such a release in another folder can be taken for a refusal; it holds for 30 minutes and a session that waited on the user would have been asked again anyway.
- The permission check of linked sessions fails closed: when the family or the stored refusals cannot be read, the call asks (family, branches) or is denied (a refusal that cannot be checked), never let through.
- A shell command that joins a sub-session's branch into other work always asks, whatever the allow rules say: `git merge`, `rebase`, `cherry-pick` or `pull` naming it, `git reset --hard` to it, `git checkout <branch> -- …` or `git restore --source=<branch>`, a push of it, and any `gh pr merge`. It is a heuristic over the text of the command (quotes are stripped, and each command of a `&&`, `;` or `|` chain is read on its own), not a guarantee: a script that builds the command at run time is not seen. Archiving has no tool at all. Both are the user's to say.
- Limitation: `waiting` for a sub-session in another folder reads the parent's folder's permission service, so a tool's `session_list` may show such a session as `working`. Both queue a message, so nothing else depends on it; the sidebar reads its status from the session list and shows it right.

### The window

- Sidebar: sub-sessions nest under the parent (a branch icon and a chevron on the parent), each with a status dot (working, idle, waiting for the user, failed) and a pull request mark. They open, stop and archive like any session. A parent with more than eight shows the first eight, then "Show N more"; the open one and any that wait for the user always show.
- Transcript: the offer card inline (the approval card), the proposal cards under the last reply, and links `[name](session:<sessionID>)` in a reply that open that session.
- Inspector: a Linked sessions block (children with status, branch and pull request; for a sub-session, "Started by").
- RPC `molly.subsessions` (`rpc.ts`): `proposals`, `start`, `dismiss`, `linked`, event `changed`.
  - The RPC has no caller identity, so the plugin cannot tell the window from a program the agent runs. What keeps an agent from clicking its own card is the server API being closed to agent processes: Code Mode `execute` reaches only the routes of `packages/core/src/codemode/api-policy.ts` (default-deny, merged with PR #40), and no RPC route is in it. `packages/core/test/codemode/api-policy.test.ts` has a refusal case for each `molly.subsessions` method.

## Tests

- `packages/plugin-team/src`: report contract parsing, model slots, role definitions, Team state building (`bun test` in the package).
- `packages/plugin-team/src/sessions/*.test.ts`: the status machine (a turn, a question, failure, the wake rule, the limit, queue delivery), notes and their neutralizing, the safety rules (permissions never above the parent's, the model ceiling, who started a turn, outside text in a turn, a retold approval, branch merges), the permission rules and their failure mode, which refusals are the user's own, the wake limit, the link, the worktree rollback and the settings.
- `packages/plugin-team/src/sessions/environment.test.ts`: own worktrees per extra folder, a folder that is not a repository left out, a failure that takes everything back, the shared case in Plan mode. `packages/core/test/plugin/subsessions.test.ts`: a scripted brain starts a session, the session works, the parent gets the report and is woken (also with the child in a git worktree, another directory); offer yes and no, an offer with allow-everything rules, a proposal started and dismissed, a note-started turn cannot start at once, outside text earlier in the turn turns `user_asked` into a card, a child the user stopped does not wake the parent, the wake limit and its reset on a user message, one session from two clicks on a proposal, the proposal cap, the limit, no nesting and role denies, messages both ways and a queued message behind an approval, a branch merge that always asks, a refusal that holds across the family, and a child that gets its own worktree of each extra folder, with its binding, links entry and recorded worktrees (all taken back when the start fails or the session is deleted). No paid models.
- `packages/core/test/plugin/team.test.ts`: real agent and config plugins resolve the roles; config loading and overrides; permission enforcement per role (rules, and that the model is never shown an edit tool); a global allow-all, a global shell allow and a v1 `permission:` block cannot reopen a read-only role, nor can an inherited session allow; redirects on `gh pr view` and `glab mr view`; a scripted session with a mock model in which the brain starts `scout` and `implementer` in one step, the test holds the model so both roles are in flight at once, reads the Team data mid-run (both `running`), releases, and reads it again (both `done`, with verdicts, tokens and cost); an advisor call; slot defaults, a config model and the inherited model reaching the spawned child. No paid models.

## Limits and open decisions

- `researcher`, `verifier` and the reviewer ask before using tools they do not know (MCP tools), because molly cannot list a user's connected tools. Allow the ones you trust in config.
- Global instruction files (`~/.claude/CLAUDE.md` through `instructions`) reach every agent, roles included; a global "you are the brain, delegate" rule would also reach the scout. Keep the brain's role in `molly`, not in a global file.
- Core was touched in one place only: `packages/core/src/plugin/internal.ts` registers three plugins (the team plugin before the config agent plugin, so config overrides apply, the guard after it, and the sub-sessions plugin after the guard), plus the workspace dependency in `packages/core/package.json`.
- `plugin-team` is private, like the other molly packages: molly does not publish core to npm, and the publish script is untouched.
