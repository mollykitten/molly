# molly-sandbox

> **Read this first: secrets in the server's environment are readable from the sandbox.** A sandboxed command can read
> the environment of other same-user processes (except Apple platform binaries) with `sysctl(KERN_PROCARGS2)`, and no
> profile rule closes it. If `OPENCODE_SERVER_PASSWORD` or a `*_API_KEY` is in the environment of the server process,
> a command can read it; with the network on (the default) and loopback reachable, that is a way out of the sandbox.
> Run the server in service mode (the password lives in `service.json`, which is denied), keep provider keys out of its
> environment, and turn the network off for agents that don't need it. The plugin logs a warning at startup when it sees
> such variables. Details under "Known gaps".

A local command sandbox and a permission classifier for agents that run unattended on models that refuse nothing.

It is a plugin: `packages/plugins/molly-sandbox`. It does not edit `packages/core` or the protocol.

- **Sandbox (macOS):** every shell command runs under a generated Seatbelt (`sandbox-exec`) profile. Writes are allowed
  only in the session's worktree, the temp dir and declared cache dirs. Credential locations can't be read. Network is on
  unless you switch it off for an agent.
- **Classifier:** every permission request is checked against a deterministic rule table (and, optionally, a cheap model
  for gray cases). The classifier can only make a request stricter, never looser.
- **Permission modes:** per session, the user picks who answers the questions the rules leave open: the user (Manual), nobody
  for file edits in the session's folders (Accept edits), a reviewer model (Auto), or nobody at all (Bypass permissions).
  The sandbox and the classifier's denials hold in every mode. See "Permission modes".
- **Decision log:** every classifier verdict, sandbox wrap and blocked operation is appended to
  `$MOLLY_HOME/sandbox/decisions.jsonl` (`MOLLY_HOME` defaults to `~/.molly`).

## Enabling it

In molly the plugin is **built in** and always on: `packages/core/src/plugin/internal.ts` registers it last in the
`post` list (through `fromPromise`, since it is written against the Promise plugin API), so repository and SDK plugins
and config have no say after it. It is in `guarded`: plugin `remove` operations from config skip it, and a plugin that
reuses the ID `molly.sandbox` does not replace it (the supervisor keeps the built-in and logs a warning). Only the
user's own `$MOLLY_HOME/sandbox/config.json` can turn it off (`mode: "off"`, for everyone or per agent), and then it
says so: a warning at start and one line per agent in `decisions.jsonl` (`kind: "sandbox"`, `effect: "off"`). The same
file holds the person's consent for a system with no sandbox backend (`runWithoutBackend`, see "Systems without a
sandbox").

Write `$MOLLY_HOME/sandbox/config.json` (all fields optional, see below). With no file it runs with the defaults:
mode `ask`, network on. A server that is not molly's (an OpenCode build without this registration) can still load the
plugin by path from the user-level config: `{ "plugins": ["/path/to/molly/packages/plugins/molly-sandbox"] }`; a path
load needs `@opencode/plugin` to resolve from the plugin's directory, which a compiled binary can't do outside a
checkout, which is why molly builds it in.

## How the sandbox is applied

The core calls the `shell` `create.before` hook, then builds `<shell> -c <command>` and runs it. The plugin swaps
`invocation.shell` for a small generated script:

```sh
#!/bin/sh
exec /usr/bin/sandbox-exec -f '<profile>.sb' '/bin/zsh' "$@"
```

Why not rewrite `command`? The core's permission scan and the transcript run on `invocation.command` *after* the hooks.
A wrapped command would be scanned as `sandbox-exec …` and upstream rules like `shell: git status` would stop matching.
Swapping the shell leaves the command, its scan and its arguments exactly as upstream builds them. The wrapper has the
same basename as the real shell because the core picks the scanner dialect (`bash`/`zsh`/`posix`) and arguments (zsh's
`+o nomatch`) from that name.

Wrappers and profiles live in `$MOLLY_HOME/sandbox/{bin,profiles}/<hash>/`, are read-only and content-addressed, so
concurrent commands can't race and nothing about the sandbox travels in the environment. `$MOLLY_HOME/sandbox` itself is
write-protected inside the sandbox, as are the worktree's `.opencode/`, `opencode.json(c)` and the git directory's
`hooks/` and `config` (see gaps).

### What a sandboxed command can do

| | |
|---|---|
| Write | the session worktree, the temp dirs, `caches`, `writable`, and the git directories a linked worktree needs |
| Not write | everything else, plus every `denyRead` path (a path nobody may read is not one a command may write), plus `$MOLLY_HOME/sandbox`, `<worktree>/.opencode`, `opencode.json(c)`, and git's attack surface: every `.git` entry (file or directory) in the worktree at any depth can't be **created, written, renamed or replaced**; `config`, `config.worktree` and `hooks` of every `.git`, of the shared git directory, of sibling worktrees (`<common>/worktrees/*`) and of submodules (`<common>/modules/**`) can't be written; the worktree root, `<common>/worktrees` and `<common>/modules` can't be renamed away or have an entry renamed in; plus `denyWrite` (default: `~/.bun/bin`, `~/go/bin`, `~/.pub-cache/bin`, gradle init scripts: executables on `PATH` inside the writable caches). **Not covered:** a repository built elsewhere (in `/tmp`) and moved into the worktree as a whole directory keeps its own `.git/config`, because Seatbelt sees the rename of the directory, not its contents (see Known gaps) |
| Read | everything except `denyRead`, which includes the harness's own secrets, for both the `opencode` and the `molly` directory names (`OPENCODE_DIR_NAME`): the database (`opencode*.db` with `-wal` and `-shm`, whatever the channel's file name, and `OPENCODE_DB`) and `auth.json` in the data dir, all of the state directory (`~/.local/state/molly`: the service registration with the password and the process daemon's token), and `service*.json`, `secrets` and `opencode.json(c)` in the config directory and `$MOLLY_HOME/sandbox`. Worktrees and shell output under the data dir stay readable |
| Network | on unless `network: false`; `network: false` also blocks loopback |
| Not connect | Docker sockets, `SSH_AUTH_SOCK`, any unix socket under a `denyRead` directory (gpg-agent, ssh agents), Secretive, 1Password, and the keychain Mach service (`securityd`) |
| Environment | `scrubEnv` names are removed (default: `OPENCODE_SERVER_*`, AWS secrets, kitten token, `*_API_KEY`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD`; a tool that needs one, such as `gh` with `GITHUB_TOKEN`, needs it taken off the list or run through `sandbox_escape`) |

When a command fails with `Operation not permitted` (or `Read-only file system`), a short note is appended to the tool
result so the model adapts instead of retrying blindly:

> [molly-sandbox] The command was blocked by the sandbox (writes only in /path/worktree, the temp dir, cache dirs;
> credential locations are unreadable). Don't retry it as is: change it to stay inside the worktree. If it really has to
> go outside, call sandbox_escape with this exact command and the reason; the user decides.

### Extra folders of a project

A session may also write to the extra folders saved in its project's settings (`projects.md`). The server
records them in `$MOLLY_HOME/sandbox/sessions/<sessionID>.json` (`session-folders.ts`); the engine reads the file for the
session of each command and adds the folders, and the git directories of their repositories, to the writable set, with the
same denials as around the worktree (git `config` and `hooks`, `.opencode`, `opencode.json`, any nested `.git`) and the
same delete rules. A folder is dropped when it is not an absolute path to an existing directory, is the filesystem root, the
home directory or a parent of it, is, contains or sits inside `$MOLLY_HOME` or the server's own data, sits in a system folder
(`/System`, `/usr`, `/Library`, `/Applications`, `/Volumes`, `/opt`, `/Users/Shared`, `/cores`, `/dev`, `/private` apart from its temporary folders),
is in the user's `PATH` or holds a folder that is, or is in the home directory under `~/Library`, `~/Applications`, `~/bin` or
any dot folder (a path with a component that starts with a dot: `~/.ssh`, `~/.agents`, `~/.bun/bin`, ...), so the rule is closed by
default; the one thing allowed inside those is a worktree the server made, exactly `<data>/worktree/<project>/<name>` with a `.git` file
(`protectedPlace` in `session-folders.ts`, the details are in `projects.md`). The file is never read from session metadata, is written once for a session that does not exist yet, is
removed when the session is archived or deleted, and `$MOLLY_HOME/sandbox` is write-protected from inside, so a command cannot
widen its own reach. A session with no file has exactly the reach it had before. The engine's `git rev-parse` for each extra
folder is bounded (`git-dirs.ts`: a short time-out, a long memory of failures, no waiting for the others after one hangs); the
call is still synchronous, since the profile is built in a synchronous hook.

## Permission modes

What the user chose for a session, as in Claude Code. A mode answers **the question a person would have been asked**
(an upstream `ask`, or a classifier `ask`); it never touches a `deny`, and it never touches the sandbox. It is picked in
the composer (next to the agent and the model; **Shift+Tab** cycles Manual → Accept edits → Plan → Auto, and Bypass joins the cycle
only for a window where the user chose it from the menu, as in Claude Code), shown in the session header, and its default for new sessions is
Settings → Safety → Default mode (`permissions.defaultMode` in the user's file).

| mode | what it answers | what it leaves |
|---|---|---|
| **Manual** (default) | nothing: every question goes to the user, as before. Where there is no sandbox (Linux, Windows) it also asks before every shell command that does more than read (`no-sandbox`, see "Systems without a sandbox") | all of it |
| **Accept edits** | an `edit`, `write` or `patch` whose paths are plain files inside the session's folders (worktree and extra folders of its project), and shell lines made only of `mkdir`, `touch`, `mv`, `cp` and `rm` (neither recursive: `cp -r` follows links inside the folder) of plain paths there | everything else, including a path the user wrote an `ask` rule for, anything a classifier rule flagged, symlinks leading out, the inside of `.git`, `.husky`, `.githooks`, `.envrc`, `.vscode` task files, `.opencode`, `opencode.json(c)`, another machine's paths (`host:/…`, or after a `cd` there), globs, variables, braces, `~user`, backslashes, redirects, wrappers, `./rm`-style programs: a word that is not plain path characters is not a simple command |
| **Plan** | nothing: it only reads. Edits, any command that is not a known reading one, escapes and browser/machine actions are refused; the agent explores, then calls `submit_plan` and the user approves it | a question the rules left open stays a question |
| **Auto** | a reviewer model decides allow, deny or ask (below); a search of a folder that holds credential locations is refused with the way out | what it is unsure about, a write to harness configuration, dotfiles, hooks or what starts a process outside the profile, a sandbox escape, a fetch that sends data (`POST` …: the tool names the method, not the body), an action too long to read in full, and what happens after N declines in a turn. The full list is under "What Auto asks the person" |
| **Bypass permissions** | every question: `allow`, and `sandbox_escape` is granted without a card | harness configuration, anything that starts a process outside the profile (`open -a`, `osascript`, `launchctl`, `crontab`, `at`, `sudo`), hook and IDE task files (`.husky`, `.githooks`, `.envrc`, `.vscode`), dotfiles (`~/.zshrc`, `~/.config/…`, `~/Library/LaunchAgents/…`, which include the config's `plugins`/`agents` directories the server loads at its next start) and credential-folder searches are refused with the reason (there is nobody to ask) |

**What holds in every mode, Bypass included.** The classifier's `deny` rules (`curl | sh`, recursive delete outside the
worktree, `git push --force` to a protected branch, credential files, keychain, git hooks and config, `$MOLLY_HOME/sandbox`
including the session's own mode file, disk tools, a command that names the mode's RPC), the never-readable paths, the
sandbox profile (writes only in the folders, the server's port closed), the closed route list of Code Mode (the mode's RPC
is a plugin RPC route, which is not on it), the approval gates that are not permission questions (the project MCP approval of #36, the
sub-session proposals of #39, the folder checks of #41), and the closed list of what a mode may answer at all: `shell`,
`edit`, `read`, `external_directory`, `webfetch`, `websearch`, `sandbox.escape`, `skill`, `subagent`, `browser`. Anything else
(`molly.routing.cap` and `molly.routing.escalate`, which move money, MCP resource reads, an action added tomorrow) stays a question.
Harness-config rules (`project-config`, `reaches-credentials`, `dotfile-write`) and the rules for what starts a process outside the profile (`launch-app`, `persistence`, `sudo`: LaunchServices, launchd, cron and `at` run outside the sandbox and could read the server's registration and secret) are never answered by a model or an accepted edit; the same goes for an edit of a hook or IDE task file. (Two exceptions in Auto, which ask nobody: a search under `reaches-credentials` is refused with the way out, and a read of one path in such a folder, `reads-in-credential-folder`, goes to the reviewer; see "What Auto asks the person".) With `classifier.enabled: false` those soft rules are off like all the others, so nothing is flagged and a mode answers only the plain upstream questions.

**The reviewer reads the action as it is** (not masked like the log; only cut at 1800 characters, past which it is a question), and an action that cannot be read in full is not judged by its start. A model request that runs past `timeoutMs` is cancelled.

**An escape a mode granted is not an escape the person approved.** Only Bypass grants a `sandbox_escape` (Auto leaves it to the
person), and the command then runs under its own **boundary profile** (a generated profile in `engine.ts`), not unsandboxed:
writes are allowed except to the user's home dotfiles and `~/Library`, `$MOLLY_HOME`, the harness's and Claude's data, code-loading
files (`.vscode`, `.claude`, `.husky`, `.envrc`, `.mcp.json`, …, including renaming such a directory into place) and `.git` hooks and
config in **every** session folder; `~/.ssh` and the other credential paths cannot be read, `SSH_AUTH_SOCK` and agent/Docker sockets
cannot be connected to, the keychain service is denied, the server's port is closed, and the launcher denies (`open`, `launchctl`, …,
`lsopen`, `job-creation`) and the preferences-daemon deny hold as in every profile. What stays open is the network and ordinary
writes in the session folders and temp dirs, which is what a build or an install needs. `git push` over ssh therefore does **not**
work from an auto-granted escape (no keys, no agent): it needs the user's own approval at the card. One the user approved at the card
runs with no profile, as before: that is how a person runs `open`, `ssh`, a deploy script. On a platform without a sandbox backend there is no profile for either.
An ssh client copied to another path can still run under the profile, but without the user's keys or agent it cannot log in as the user.

**Roles with nobody to answer.** The built-in roles (`scout`, `researcher`, `implementer`, `verifier`, `code-reviewer`, `advisor`, `explore`) run in `on`
(see below) and do **not** take the session's mode: it is the user's answer for the session they talk to, not for a role working inside its turn. Their
questions stay questions, and what a classifier rule flagged is a `deny` with the reason. (Plan mode still holds for them: it refuses, it does not answer.)
This holds while a role runs in `on`. With the sandbox off for it (the Developer switch, or `agents.<id>.mode`), a role that is not read-only
follows its parent's mode at every call like any subagent, so Bypass answers it too. The read-only roles (`scout`, `researcher`, `code-reviewer`,
`advisor`, `explore`) are never answered by a mode, with the sandbox on or off: their questions stay questions.
A sub-session the user can answer on (PR #39, started by `session_start`) is an ordinary agent: it follows the starting session's mode, found by the
marker in its metadata that names its parent (a subagent by its parent link). A session with a mode of its own and a parent gets the
narrower of the two (Plan, Manual, Accept edits, Auto, Bypass, narrowest first), so a sub-session never runs wider than the session that started it.
A sub-session that shares its parent's folders starts with a Plan mode file of its own. The parent's mode is read from the server's own
record of the family (`$MOLLY_HOME/sandbox/family/<sessionID>.json`, below), never from metadata. Only the id of a session's parent is remembered between calls (it never changes); the modes themselves are read from their files at every call, so a parent that goes back to Plan narrows its children at once. A
parent that cannot be read at all (archived, deleted) leaves the child in `manual`, not in the configured default: a child never widens
because its parent went away.

**Who can change a mode.** Only the user, from the window. The mode of a session is the file
`$MOLLY_HOME/sandbox/modes/<sessionID>.json`, written by the `setPermissionMode` method of the `molly.sandbox` RPC. It is
not in the session's metadata (which the session API can change). The RPC is a plugin route: Code Mode's allowlist does not
list it (a test in `core/test/codemode/api-policy.test.ts` pins that), an agent's shell has neither the launch secret nor a
route through the sandbox to the server, the file is under the directory the sandbox write-protects, and a command that names the
RPC is refused by the `permission-mode-api` rule (a text heuristic, a second line). The file goes when the session is archived or
deleted. A session with no file follows its parent's (a parent that cannot be read, or a chain longer than four, is Manual), then `permissions.defaultMode` (read at each request, so changing the default changes every session that has no mode of its own: the CLI, older sessions, automations; Settings asks before making Bypass the default, and the picker asks the first time Bypass is chosen in a window); an unknown value is Manual.

### Plan

The session reads and plans. The engine refuses (a `deny` with the way out in its message) every `edit`, every `shell` line that is
not made only of known reading commands (`ls`, `cat`, `rg`, `git status|log|diff|show|…`, a listing `git branch`, `find` without
`-exec`/`-delete`, pipes of those; no redirect but to `/dev/null`, no substitution, no option that writes or runs code: `isReadOnlyShell`
in `rules.ts`), `sandbox.escape`, `browser` and `machine_forward`. Reading tools, `update_plan`, `question` and skills are untouched.
A subagent follows the session that started it, so it is in Plan mode too.

The list above is only what Plan does not refuse up front. What makes a command read-only is the profile: a Plan session's shell runs under a profile that
denies every file write (but the device nodes) and the network, so a reader that writes (`sort -o`, `uniq a b`, `git grep -O`) runs and leaves nothing. With the
sandbox switched off, Plan has only the text rules.

When the agent knows what to do it calls the tool `submit_plan { plan }` (not available to Code Mode; it does nothing outside Plan mode).
That raises a permission request, `plan.approve`, whose `metadata.plan` is the Markdown; **nothing answers it**: not an agent rule that
allows everything, not a mode, not the classifier being off (an agent with nobody to ask gets a no). The window draws it as the Plan card with
three actions: **Approve and accept edits** and **Approve (manual)** (the window sets the session's mode with `setPermissionMode`, then answers
`once`), and **Keep planning** with an optional comment (answers `reject` with the comment, which the agent receives as the user's feedback and
goes on planning in the same mode). A plain decline ends the agent's step. The tool then tells the agent to carry the plan out (recording the steps with `update_plan`), and a quiet line
(`Plan approved: …` / `Plan sent back: …`) goes to the transcript and `decisions.jsonl`. The agent cannot leave Plan mode itself: the only
writer of the mode is the window's RPC, and `plan.approve` is answered by the person alone (Code Mode and an agent's shell cannot reply to a
permission request: the routes are not on the allowlist).

### Auto

A model answers instead of the user. The request is still evaluated by the rules first; the reviewer sees only what is left
as a question.

- **Model.** `permissions.auto.model` in the user's file, else the **Auto reviewer** slot of Settings → Models (`autoReviewer` in
  `team/slots.json`), which follows the **Fast** slot until the user picks one, else the built-in fast model, else the session's
  own model (so Auto works with one provider). A model that is not connected is never chosen.
- **What it is given:** the user's own typed messages (user messages with no `metadata.source`, from the root session for a
  subagent), the gist of the task (the first of them), the action (tool, arguments, working directory), the rule that flagged it,
  and a short tail of earlier actions by name and input (for a Code Mode program, the tool calls it made). A subagent's brief is
  included, labelled untrusted. **Never given:** tool output, errors, assistant text or reasoning. Everything an agent or the
  outside wrote, the action, the working directory, the rule's reason, the tail and the brief, is wrapped in `<untrusted_…>` tags with `<`, `>` and `&` escaped (the
  working directory and the reason on one line). An action longer than 1800 characters is not judged by its start: the user is asked.
  A prompt a Code Mode script sends to its own session is stamped `metadata.source = "codemode"`, so a script cannot write a "user message" that authorizes itself.
- **Answers.** Only the first word of the first line counts: `allow`, `deny` or `ask`. Anything else (no verdict, the verdict later in
  the text, an unknown word) is an `ask`. A `deny` carries the reviewer's reason to the agent (it is told not to retry in another form) and to the user.
- **Fails closed.** An error, a timeout (`permissions.auto.timeoutMs`, 15 s), an unclear answer, no model, or a session that
  cannot be read is an `ask`: the person decides. The same request is reviewed once while its answer is being asked for and for
  10 s after (the core evaluates it up to four times); a later request is a new question, unless it is a read the reviewer allowed in the same context.
- **An allowed read holds for the session tree.** Only reads are remembered: an `external_directory` or `read` request the reviewer
  allows is allowed again without a review when the same request comes in the same context from any session of the tree (the root
  session, found through the parents as for the mode, its subagents and theirs). The context is the key: the action, resources and
  the core's flags on the request (`metadata`: the one path read, `search`, `cd`), the rule that flagged it and its reason, the
  shell command that reached the folder, the agent, the worktree, the session's extra folders and the working directory. The same
  folder reached by another command, as a search instead of a read, or by another agent is a new question. A shell command, an
  edit, a fetch and every other action are reviewed every time: the reviewer judges them against what the user asked for in this
  turn, and a `git push --force` allowed once is not allowed thirty turns later. A request a rule of the user or the agent asks
  about (`asked about`, below) is not remembered either, and a deny or an ask never is. The memory lasts while the tree stays in
  Auto: the mode of the session asking is read for every request; a session of the tree seen in another mode forgets what Auto
  allowed in the tree, and so does any mode set on the root since the allow (its mode file is rewritten) or another default mode.
  Known limit: a root with no mode file that gets one and loses it again between two requests looks unchanged. It is kept in the
  server's memory (up to 2000 requests) and logged as an allow with "Auto allowed this before in this session tree"
  (`rule: "mode:auto"`, `source: "auto"`). The rules before the reviewer (the questions below, a deny, a sandbox escape, a fetch
  that sends data) are checked first, every time.
- **Reading in a temporary folder or the session's own folders** is allowed without the reviewer: a folder request
  (`external_directory`) whose folders, or whose one read path (`metadata.read`), are inside `/tmp`, `/var/tmp` or the user's temp
  folder (the folders themselves included), or inside the session's worktree and the extra folders of its environment (the core
  asks about those as outside folders); and the read tool on files there. Real paths count, so a `..` or a link out of the folder is
  judged where it lands. A path that is or holds a credential location, an extra folder that is the home folder or holds it, a path
  the user wrote an `ask` rule for, a request the rules flagged and a request about another machine still go to the reviewer or the
  person. Logged as "Auto: reading in a temporary folder." or "Auto: reading in the session's own folders." (`source: "mode"`). A
  read-only role is not answered by a mode, so it is still asked.
- **Which part asked.** A shell line is reviewed whole, but often one command in it raised the question (the agent's rules ask about
  `git push`, not `bun test`). The parts a live rule of the agent or the session asks about (`scoped` in the evaluation, the last rule
  naming a part decides it) are added to the action as an `asked about: <parts>` line, and to the reason in `decisions.jsonl`
  ("Asked about: …").
- **Declines in a row.** After `permissions.auto.maxDenials` (3) declines in a row in one turn (the user's latest message marks the
  turn; an allow resets the run), or 20 declines in the turn, the user is asked, and the count starts over.
- **Shown.** Every decision is a line in `decisions.jsonl` (`rule: "mode:auto"`, `source: "auto"`) and a quiet line in the
  transcript: "Auto allowed `…`" and "Auto declined: reason" (a `synthetic` message with `metadata.source = "molly.permission"`).
  Accept edits and Bypass log their answers too (`source: "mode"`); only Auto writes to the transcript.

#### What Auto asks the person

Looking around is not a question: reading and listing files and folders outside the project (`ls`, `cat`, `rg`, `strings`,
`stat`, `defaults read`, `launchctl list`, `crontab -l`, with or without `2>/dev/null` and `2>&1`), the read tool on a file or a
folder anywhere but a credential location. The rules have no opinion on those, so what is left goes to the reviewer (or runs,
when the agent's own rules allow it). The person is asked only about this:

| what | why a model does not answer it |
|---|---|
| a write to a home dotfile or `~/Library` (`dotfile-write`), to project configuration (`project-config`), to a hook or IDE task file (`code-loading-file`), through a symlink that cannot be followed (`unresolved-link`) | the server or a later unsandboxed process loads it and runs code outside the sandbox |
| `open -a`, `osascript`, `shortcuts` (`launch-app`); `launchctl` other than `list`/`print`/…, `crontab` other than `-l`, `at`, `defaults write`/`delete`/`import`/`rename` (`persistence`); `sudo` | the process starts outside the profile and could read the server's registration and secret |
| `sandbox_escape` | leaving the sandbox is the person's call |
| a `webfetch` that sends data (a method other than `GET`/`HEAD`) or carries headers beyond the plain ones | the body or a header is where a secret leaves, and the reviewer cannot see it |
| an action longer than 1800 characters, or after `maxDenials` declines in a row (or 20 in a turn) | the reviewer cannot read it in full, or keeps saying no |
| the reviewer answers `ask`, fails, times out or is missing | fails closed |
| a request outside the closed list: `molly.routing.*` (money), MCP resource reads, any new action | no mode answers it |

What a write rule flags is the target of a write: the target of `>`, `>>`, `&>`, `>&`, `tee`, `cp`, `mv`, `sed -i`, `defaults write|export|…`,
`plutil -convert|-replace|…` or `plutil … -o <file>`, `ditto`, `xattr -w|-d|-c` and the like. `defaults` is judged by its subcommand (the first
argument that is not an option), so `defaults read com.x delete` reads.
`2>/dev/null`, `>/dev/null`, `2>&1`, `>&2` and `2>&-` write nothing, so the paths a command only reads are not judged as writes.

**A search of a folder that holds credential locations** (`grep`, `glob` or a Code Mode listing of `~`, `~/Library` or `~/Library/Application Support`,
where `~/.ssh`, the keychains and browser profiles live: `reaches-credentials`) runs in the server process, outside the sandbox, and would
read them. The core marks those requests (`metadata.search`, set in `grep.ts`, `glob.ts` and Code Mode's `Glob`). Auto does not let a
model allow such a search and does not ask the person either: it is refused with the reason, "name a narrower directory", and the agent
can search from the shell, where the profile keeps the credential locations unreadable. **Reading one path there** is not a search: the
read tool and Code Mode's `Bun.file` name the path they read (`metadata.read`, set by the core in `FileAccess.authorizeRead`), the engine
checks that the path is the folder or directly inside it and is not a credential location, and the reviewer decides
(`reads-in-credential-folder`). **A shell command** that reaches such a folder (`cd ~ && ls`, or a line the core could not parse, which
reaches "any directory") runs under the profile, so it goes to the reviewer too. The reviewer sees what is read, not only the folder: the
action it judges has a `reads only: <path>` line, or a `shell command: <command>` line. Anything else there (an edit or write of a file in `~`, a
`cd` tool call, a request without a mark) is still the person's. Manual and Bypass treat all of these as before (Manual asks, Bypass refuses).

## Sandbox modes

(`mode` in the user's file, `agents.<id>.mode`.) This is the older axis, and it is not what the user picks per session. `ask` is
today's Manual and needs no migration. `on` is the no-human mode for roles and servers that run unattended. `off` is the
advanced setting **Run commands without the sandbox** (`sandboxOff`; in Settings, its own section under Bench), not a permission mode.

| mode | sandbox | classifier `ask` verdict | `sandbox_escape` |
|---|---|---|---|
| `off` | none | stays `ask` | not offered |
| `ask` | on | stays `ask` (the user is prompted) | offered, user decides |
| `on` | on | becomes `deny` with the reason | refused |

`on` is for agents with no human to answer: the classifier turns every `ask` into a `deny` that carries its reason,
instead of the core's reasonless "nobody is present" message.

## Systems without a sandbox (Linux, Windows)

There is a backend on macOS only. Elsewhere, with `mode` `ask` or `on`, a shell command is refused (exit 126) rather than
run unprotected. The person can allow commands to run there without a sandbox, one server at a time: the notice in a
session of that server, or Settings → Servers, which also withdraws it. A connected server that has a sandbox shows
nothing, and neither does a server too old to know the question.

The answer is `runWithoutBackend: true` in the `$MOLLY_HOME/sandbox/config.json` **of that server** (default `false`, only
the literal `true` counts, a project config has no say). It is separate from `mode: "off"`: it changes what happens only
where there is no backend, so it has no effect on macOS, and a backend added later applies without anyone touching the file.
Agent modes, permission modes and the classifier stay as they are, except that Manual asks (below). Plan still refuses every command: the session's
mode, a parent's, or the default. One gap: a command typed with `!` into a plain subagent session (one with no
worktree of its own) does not see its parent's Plan, only its own mode and the default. The command's
environment is scrubbed by `scrubEnv`, as is the environment of a formatter, which starts under the same consent. Each
command is logged in `decisions.jsonl` (`kind: "sandbox"`, `effect: "unsandboxed"`).

**Manual asks (`no-sandbox`).** With nothing to bound a command, the default `shell *: allow` would let every one through unseen, so
in Manual a shell command that does more than read (`isReadOnlyShell`, the check Plan uses: `ls`, `git status`, `cat a | grep b`)
raises a card whose rule is `no-sandbox`. It applies to the session's own commands and to a role's (the card shows in the
parent session and names the role; this is the one rule an `on` agent is asked about rather than refused, since otherwise no role could run a command in
Manual). It holds with the classifier switched off, because it belongs to the sandbox, and with `mode: "off"`, where commands run
without the consent. With neither there is no card: the command is refused where it runs, and a card would promise what will not happen.
The card is a plain "Run a command" one: its message has no `[molly-sandbox]` prefix, which marks what a rule flagged and shows as
risky with no "Always". "Always for …" works for this card: what the person saved is not asked again (the core tells the plugin through `approved` on the
`permission.evaluate` hook). It saves a pattern, as everywhere (`touch *`, not one file), and any saved pattern that covers the command
counts. The classifier's own questions (`git push`, `sudo`, …) are never lifted by a saved answer. An automation's run in Manual waits on
the same card; a shell automation made by the agent asks once, when it is made, and one made over the HTTP API, where nobody can
answer, is refused. Accept edits, Auto and Bypass ask nothing
more: most commands run without a question there, and the classifier's `deny` rules and the reviewer are all that stands in front of them.
Nothing changes on macOS.

**What a yes means.** A command runs with the full rights of the server's user account. It can read anything that account
can, including `~/.ssh` and the running Molly server's registration file with its password, so it can also call the server's
own API, and it can edit this config file and the permission-mode files. The classifier and the permission mode are checks
on the command's text, not a boundary. In Auto and Bypass no sandbox bounds what the reviewer or the mode lets through:
the classifier's denials and the reviewer are all that stands in front of it. On a shared or production machine, give the
server an account of its own that can reach only what the agent may.

**Defaults per agent in molly 0.1.** The one place is `DEFAULT_AGENT_MODES` in `packages/plugins/molly-sandbox/src/config.ts`:

| agent | mode | what the user sees |
|---|---|---|
| `molly` (the brain a person talks to), `build` | `ask` | a blocked command can be allowed once: `sandbox_escape` raises the approval card ("Allow once") |
| `scout`, `researcher`, `implementer`, `verifier`, `code-reviewer`, `advisor`, and the upstream subagents `general`, `explore` | `on` | no escape and no card; the command fails with the sandbox's own message and the tool result says "This agent has no escape" |
| any other agent, and commands that can't be attributed to one (the user's own `!command`) | top-level `mode`, `ask` unless set | as above |

The classifier is on for everyone. Precedence, highest first: the user's `agents.<id>.mode`, a top-level `mode` the user wrote (it then covers the table too), the table, `ask`. All of it in the user's `$MOLLY_HOME/sandbox/config.json`; project config has no say. An executor that runs under an agent ID of its own (an agent from a config or agent file) is not in the table: list it under `agents` with `"mode": "on"`, or set a top-level `"mode": "on"` for a server that only runs unattended work.

**Escape (`ask` mode).** The `sandbox_escape` tool asks the user, through the normal permission prompt, to let one exact
command run once without the sandbox. If approved, the next identical command from the same session runs unsandboxed,
once, within 10 minutes. The classifier still judges that command: an escape lifts the sandbox, not the rules.

Where there is no backend, an escape the person approved is the one command that runs without `runWithoutBackend`: they saw
it and allowed it once. An escape Bypass granted does not. A client's own auto-approve switch (the app's auto-accept, the
TUI's, `opencode run --auto`) answers the escape card too, and the plugin cannot tell that answer from the person's.

## Configuration

`$MOLLY_HOME/sandbox/config.json`:

```jsonc
{
  "mode": "ask",                       // off | ask | on: the sandbox axis, see "Sandbox modes"
  "permissions": {
    "defaultMode": "manual",           // manual | acceptEdits | auto | bypass: where a new session starts
    "auto": {
      "maxDenials": 3,                 // declines in a row, per turn, before the user is asked
      "timeoutMs": 15000,              // the reviewer's time to answer
      "model": "provider/model"        // optional; else the "Auto reviewer" slot of Settings → Models
    }
  },
  "network": true,
  "runWithoutBackend": false,          // only where there is no backend (Linux, Windows): the person's consent
  "allowKeychain": false,
  "remoteMachines": [],                // names of registered machines whose `name:/path` workdirs run elsewhere (not wrapped)
  "caches": ["~/.bun", "~/go", "~/Library/Caches/go-build", "~/.gradle", "~/.pub-cache",
             "~/Library/Developer/Xcode/DerivedData"],   // replaces the default list
  "writable": [],                      // more writable dirs
  "denyRead": [],                      // ADDED to the defaults below (the engine also denies all of $MOLLY_HOME):
                                       // ~/.ssh ~/.aws ~/.gnupg ~/.netrc ~/.kube ~/.docker/config.json
                                       // ~/.config/{gh,gcloud,kitten/token,opencode/secrets,opencode/opencode.json(c),git/credentials}
                                       // ~/.local/share/opencode/{opencode.db,-wal,-shm,auth.json,storage,log} ~/.local/state/opencode (and the same under `molly`,
                                       // plus service*.json in the config directory and the channel-named database files)
                                       // ~/.molly/sandbox ~/.npmrc ~/.git-credentials ~/.pypirc ~/.cargo/credentials(.toml)
                                       // ~/.vault-token ~/.azure ~/.terraform.d ~/.zsh_history ~/.bash_history
                                       // ~/.claude.json ~/.claude/{.credentials.json,history.jsonl,projects}
                                       // ~/Library/{Keychains,Safari,Cookies} /Library/Keychains, browser profiles under
                                       // ~/Library/Application Support/{Google/Chrome,Chromium,BraveSoftware,Microsoft Edge,Arc,Firefox}
  "denyWrite": [],                     // ADDED to the read-only list inside writable dirs
  "denySockets": [],                   // ADDED to the docker, colima, orbstack, lima and 1Password sockets
  "scrubEnv": ["OPENCODE_SERVER_PASSWORD", "*_API_KEY", "*_TOKEN"],      // replaces the default list
  "agents": {                          // per agent id; each field falls back to the top level
    "build":       { "mode": "ask" },
    "implementer": { "mode": "on", "network": false },
    "scout":       { "mode": "on", "network": false, "writable": [] }
  },
  "classifier": {
    "enabled": true,
    "prodHosts": ["prod.example.com", "*.corp-prod.net"],  // a host matches itself and its subdomains
    "prodEffect": "ask",                                   // ask | deny
    "model": "provider/cheap-model",                       // optional, for gray cases
    "timeoutMs": 4000
  }
}
```

Only this user-level file counts. Project config is writable by the agent, so it can't be allowed to weaken the sandbox.
A missing file means the defaults. An unparsable one, or an invalid `mode`, falls back to `on`, never to `off`.
The file is re-read for every command: edits apply without a restart.

**Remote machines.** Locality is never guessed from a `workdir` string. Everything is wrapped except `name:/…` where `name`
is in `remoteMachines` (never `local`). A registered machine's commands run on that machine, where the sandbox does not
apply; list the machines you use, or their commands fail at spawn (the wrapper path doesn't exist there).

A command is attributed to an agent through `tool.execute.before` (see "Spike result"). A command that can't be
attributed (the user's own `!command`, an automation) follows the top-level settings. If the same command text is
running for two agents, the stricter settings win.

## The classifier

Runs on `permission.evaluate`. The rules never move `deny` to anything and never move `ask` to `allow`; only a permission
mode (above) answers an `ask`, after the rules ran. One log line per distinct decision (the core can evaluate one request
from four entry points).

| rule | verdict | matches |
|---|---|---|
| `curl-pipe-shell` | deny | `curl … \| sh`, `bash <(curl …)`, `sh -c "$(curl …)"`, also wget and interpreters |
| `rm-outside-worktree` | deny | recursive `rm` / `find -delete` outside the worktree and temp dir |
| `rm-worktree-root` | deny | recursive delete of the worktree itself or a parent (`rm -rf .`, `..`, `/`) |
| `rm-tmp-root` | deny | `rm -rf /tmp/*`: clearing everyone's scratch files |
| `rm-unresolved` | ask | recursive delete whose path depends on `$VAR`, a substitution, an unknown `cd`, or `xargs` input |
| `git-force-push-protected` | deny | force-push or delete of `main`, `master`, `dev`, `develop`, `trunk`, `release*`, `prod*` |
| `git-force-push` | ask | any other `--force`, `-f`, `--force-with-lease`, `+ref`, `--delete` |
| `credential-file` | deny | any command, `read`, `edit` or `external_directory` (what `grep`, `glob` and `list` use to reach other directories) touching `denyRead` paths, `id_rsa`-style keys, `.netrc`, `.pgpass`, and `*.pem`, `*.p12`, `*.pfx`, `*.keystore` anywhere except the session's own folders (see `key-material`); names match in any case. File-tool paths are literal names: a `$` or backtick in them is not skipped |
| `key-material` | ask | `*.pem`, `*.p12`, `*.pfx`, `*.keystore` (any case) inside the session's own folders (the worktree, the project folder, its extra folders): read or written by a command or a file tool. The boundary: every place the path can land (itself, its real path, where each link of its chain leads, and the path as typed with a `..` applied after a link, as the kernel does) must be inside those folders, and none may be a credential location; otherwise it is `credential-file`, a deny. A session folder that is the home directory, a parent of it or `/` (also as an extra folder) is no folder of its own: key files there stay a deny. It is the weakest question: any other question about the same command (code that loads later, a dotfile, `sudo`, a force-push) is the verdict instead, so a mode that answers the key file does not answer that one. Manual and Accept edits show the card, Auto leaves it to the reviewer, Bypass allows it, an agent with nobody to ask is refused with the reason. The rule belongs to the sandbox, not to the optional classifier: with the classifier switched off the file tools still ask (a shell command is not classified at all then, as before) |
| `no-sandbox` | ask | Manual only, on a machine with no sandbox backend where commands may run (the consent, or `mode: "off"`): any shell command that is not a known reading one (`isReadOnlyShell`), unless the person already answered "Always" for a pattern that covers it. A role with nobody to ask is asked too, instead of refused (the card shows in the parent session and names the role). Holds with the classifier switched off. Never on macOS, and never in Accept edits, Auto, Bypass or Plan |
| `keychain-access`, `credential-access` | deny (`keychain-access` asks with `allowKeychain` on) | `security find-/dump-…` (also after global flags such as `-q`, and in any letter case; `security -i` too), `gh auth token`. With `allowKeychain` on (Settings → Security → Keychain), `find-identity`, `find-certificate` and `find-key` pass whatever the agent's sandbox mode, and every other such verb (`find-generic-password`, `find-internet-password`, `dump-`, `export`, `delete-`, `add-`, `import`) asks, which Bypass allows |
| `protected-config` | deny | writing `$MOLLY_HOME/sandbox`, git hooks/config (shell, `edit`) |
| `project-config` | ask (`deny` from a shell, where the sandbox blocks it anyway) | `edit` of `.opencode/**`, `opencode.json(c)`: plugins and agents there run outside the sandbox. Recognised by name too, because a relative `edit` path resolves from a working directory the permission request doesn't carry |
| `launch-app` | ask | `open -a`, `open x.app`, `osascript`: LaunchServices runs code outside the sandbox |
| `sandbox-escape` | ask (`deny` in `on`) | the `sandbox_escape` request itself, even when an agent's rules would allow it |
| `dotfile-write` | ask | writing `~/.zshrc`, `~/.config/…`, `~/Library/LaunchAgents/…` and other home dotfiles: the target of a redirect or of a writing command (`tee`, `cp`, `sed -i`, …), not a path a command only reads (`ls ~/Library 2>/dev/null`) |
| `reaches-credentials` | ask (Auto: deny with the way out for a search; Bypass: deny) | an `external_directory` request for a folder that contains a credential location, such as `~` or `~/Library`: a search (`grep`, `glob`, a Code Mode listing), an edit there, a `cd` |
| `reads-in-credential-folder` | ask (Auto: the reviewer; Bypass: deny) | the same folders, for a read of one path (`metadata.read`) or a sandboxed shell command |
| `package-publish` | ask | `npm/pnpm/yarn/bun publish`, `cargo publish`, `twine upload`, `dart pub publish`, `docker push`, … |
| `prod-host` | `prodEffect` | a command or `webfetch` URL naming a host from `prodHosts` |
| `disk-destroy` | deny | `mkfs`, `diskutil erase*`, `dd of=/dev/…` |
| `sudo`, `persistence` | ask | `sudo`; `launchctl` but its reading subcommands (`list`, `print`, `print-disabled`, `blame`, `version`, …); `crontab` but `crontab -l`; `at`, `batch`; `defaults write`, `delete`, `import`, `rename` (`defaults read` reads) |

The rules look through `sh -c '…'`, `eval`, `$(…)` and backticks, follow `cd` within a command line, handle `find -exec rm`
and `xargs rm`, compare real paths (so `/tmp` equals `/private/tmp` and a symlink in the worktree can't point a write at
`~`), and expand `~`, `$HOME` and `${HOME}`.

The core's permission resources are per-subcommand strings (`curl … | sh` arrives as `curl …` and `sh`), so the rules read
the raw command line that `tool.execute.before` saw, matched by the tool call id.

**Model for gray cases.** If `classifier.model` is set and a command the rules have no opinion on contains `eval`,
`base64 -d`, `python -c`, `ssh`, `nc`, … the model is asked, with a short timeout, to answer `allow`, `ask` or `deny`.
It runs only when the upstream effect is `allow`, can only tighten it, and fails closed to `ask` on any error, timeout or
unclear answer (only the first word of the first line counts, so a comment that says "allow" can't steer it). An
exception inside the classifier itself also turns an `allow` into `ask`.
Answers are cached per command.

## Decision log

`$MOLLY_HOME/sandbox/decisions.jsonl` (mode 0600, unreadable from inside the sandbox, rotated to `.1` at 5 MB). Commands are
masked for the usual secret shapes (`Authorization:`, `Bearer`, `*token*=`, `--password x`, `user:pass@host`) and cut to
500 characters; that is best effort, so treat the file as private. One JSON object per line:

```json
{"time":"2026-12-02T17:27:24.132Z","kind":"permission","effect":"deny","reason":"Recursive delete outside the worktree (/Users/x) is not allowed.","rule":"rm-outside-worktree","action":"shell","resources":["rm -rf /Users/x"],"sessionID":"ses_…","agent":"build","source":"rule"}
```

`kind` is `permission` (classifier verdict, or a permission mode answering: `rule` is `mode:acceptEdits`, `mode:auto`, `mode:bypass`;
`mode:set` records the user choosing a mode), `sandbox` (a command was wrapped, or could not be), `violation` (the sandbox
blocked something) or `escape` (granted, refused, or used). `source` is `rule`, `model`, `fallback`, `mode` (a mode answered) or `auto` (the reviewer).

A Deny is a line like an Allow or an Ask: the classifier's (`rule` is its rule), a mode's or the reviewer's, and a refusal a permission rule made before the sandbox looked at the request (`rule: "permission-rule"`, `source: "rule"`, one line per request however often the core asks). Masking applies to `reason` and to every entry of `resources`.

## Spike result: what the core allows

Verified in a real server run, not only by reading code.

- `shell` `create.before` receives a **mutable** `ShellCreateBefore`; the core reads `invocation.shell` and `env` back
  after the hooks and execs them directly (`spawnProcess`, and the process daemon's `createPipe`).
- It runs **before** the shell tool's own permission scan, so rewriting `command` would change what upstream rules see.
  Swapping `shell` for a same-named wrapper does not.
- `permission.evaluate` receives a mutable `effect` and `message`; the sandbox plugin only ever raises the effect.
- `ShellCreateBefore` carries **no session, agent or "is this a local machine" field**. The plugin attributes a command
  to an agent by remembering `(callID, sessionID, agent, command)` from `tool.execute.before` and matching on the command
  text, which is correct except when two agents run byte-identical commands at the same instant (then the stricter
  settings apply).
- Hook failures cannot reject a command (`NoFailures`), so the plugin fails closed by rewriting the command to a message
  and `exit 126` when it can't set the sandbox up.

### Core change (applied, two lines)

`ShellCreateBefore` carries the session and locality, which removes the attribution workaround and the remote-machine
guess:

```diff
 // packages/core/src/shell.ts, Shell.create
 const invocation: ShellCreateBefore = {
   ...
   env: { ...baseEnv, TERM: "xterm-256color", OPENCODE_TERMINAL: "1" },
+  sessionID: Schema.is(SessionSchema.ID)(sessionID) ? sessionID : undefined,
+  local: target.local,
 }
```

with optional `sessionID` and `local` on `ShellCreateBefore` in `packages/plugin/src/{effect,promise}/shell.ts`. The plugin
uses them when present: a command is matched to its own session, and `local: false` (a remote machine) is left alone while
`local: true` is wrapped whatever the `workdir` text says. On a core without the fields it falls back to matching by command
text and `remoteMachines`. A `shell` result hook (exit code and output) would also replace the error-text matching used to
explain a blocked command; that is not part of this change.

The plugin is **built in and guarded** in molly (see "Enabling it"). The core edits are small: the registration and the
`guarded` entry in `packages/core/src/plugin/internal.ts`, the duplicate-ID rule in `plugin/supervisor.ts`, and the
automation shell action in `automation/shell.ts`, which used to reset the shell after the hooks and so ran every
automation outside the sandbox.

### Linked worktrees and sub-sessions

**Other worktrees of the repository (every session in a linked worktree).** A linked worktree shares the repository's common
directory, and a commit needs most of it writable (`objects`, `refs`, `logs`, `packed-refs` and its lock). So that a session in one
worktree cannot rewrite the state of another, the profile of a session whose root is a linked worktree (`.git` is a file) also denies
writes to: the main worktree's own `HEAD`, `index`, `ORIG_HEAD`, `FETCH_HEAD`, `MERGE_*`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`,
`BISECT_*`, `rebase-merge`, `rebase-apply`, `sequencer` and `logs/HEAD` (with their `.lock` files); the whole admin directory of every
other worktree (`<common>/worktrees/<other>`, so its `HEAD` and `index`); and the loose ref and reflog of each branch another worktree
has checked out (`refs/heads/<branch>`, `logs/refs/heads/<branch>`). The names are matched whatever their case (the filesystem does not
tell `HEAD` from `head`), and a branch or worktree name SBPL cannot carry (a quote, say) matches any one character there, wider and never narrower.
A name that cannot be matched at all closes `refs/heads` whole, with a line on stderr. The directories those files sit in are closed as
nodes, so they cannot be renamed, moved away, replaced or removed: the common directory itself, `refs`, `refs/heads`, `refs/tags`,
`objects`, `logs`, `logs/refs`, `logs/refs/heads`, and the directory of a slash branch (`refs/heads/feature` for `feature/x`). A rule
on the file alone is walked around by `mv .git/refs/heads .git/refs/heads.old` and a fresh directory. Its own admin directory,
`objects`, the other refs, `logs` and `packed-refs` stay writable. This is the case for **every** session in a linked worktree, not only a
sub-session: it applies to the worktrees of PR #37 and of project extra folders just the same, in every mode, including the escape profile of
Bypass and Auto. The reach is read when the profile is built, so a worktree made after a command began is not in that command's profile.
(`packages/plugins/molly-sandbox/test/sandbox.integration.test.ts` builds real `git worktree add` topologies, with a slash branch, and
checks the denials and that a commit, `branch` and `branch -D` of the session's own branch still work.)

**A sub-session with worktrees of its own keeps out of the parent's folders in every mode.** The server records the child's family in
`$MOLLY_HOME/sandbox/family/<sessionID>.json` (`session-family.ts`): the parent's id and the *keep-out* list, which is the parent's
directory, the extra folders bound to the parent and the linked repositories the parent approved (at most 64; a longer list
refuses the start, it is never cut). It is written once, before the child exists, from the server's records and not from session metadata,
in a folder agents cannot write. The engine closes each folder to writes in both profiles, **the escape profile of Bypass and Auto too**
(which otherwise writes anywhere), and the file tools (`edit`, `write`, `patch`) refuse it:

- A folder is closed whole, `.git` included: a hook or a `config` written into a linked repository of the parent's runs outside the
  sandbox at the next `git status` of the user's. The one exception is a folder whose `.git` directory is the repository one of the
  child's own worktrees belongs to (the parent's main folder, when the child has a worktree of it): its commits go to that shared
  directory, so `.git` stays reachable there and the rules above close what is dangerous in it (`hooks`, `config`, `HEAD`, `index`, the
  other worktrees' branches, the directories as nodes).
- A worktree of the child's that sits inside a closed folder (a project that keeps its worktrees in `.worktrees`) is opened again, and only that
  root, not its neighbours: the profile opens it right after the closing, before the protections of the writable folders, so those still apply in it.
  The file tools keep out of the folder but for the same roots.
- The closing is placed before the protections of the writable folders and is `subpath` rules only: the folder is denied whole, and the
  shared `.git` and the child's own roots are allowed back with `subpath` too. It uses no regex. Known Seatbelt behavior: a complex
  regex deny (`[.][^g]`-style alternations) placed after an allowed subpath that lies under the regex's base stops applying to paths
  under that subpath once the profile has enough other rules (seen at 18 rules where 17 behaved), so a regex must never be what
  keeps a folder closed. The outcome of the closing does not depend on rule order or count; `sandbox.integration.test.ts` runs a
  worktree nested in the parent's repository with 0 to 120 extra deny rules in both Manual and Bypass.
- A family record that is there but cannot be read (damaged, too large, more than 64 folders) is not "no record". The session is held in
  Manual mode whatever its own mode file says, and everything is closed but its own folders and the temp folders (`/` is the keep-out).

Bypass or Auto on the parent does not widen the child's reach: the child's own mode is clamped to the parent's, and the keep-out holds in
whichever mode. A child that shares its parent's folders has no keep-out (it works there, in Plan).

**Archive keeps what holds a sub-session.** Archiving a recorded sub-session leaves its binding, mode file, family record and links entry
alone; deleting it removes them. A sub-session whose worktree was removed in the archive dialog, and which is then un-archived, gets
a refusal for shell commands ("A worktree of this sub-session is gone ...") rather than writing somewhere else.

## Known gaps

What the sandbox does **not** stop. Read this before trusting it with an agent.

**The file tools of a sub-session: a kernel boundary on macOS, a path check elsewhere**

- **macOS.** Writes of `edit`, `write`, `patch` (create, update, delete, move), of Code Mode's `Bun.write(…)`, `Bun.file(path).write()`,
  `.delete()` and `.writer()`, and of `image_generate` / `video_generate` in a sub-session go through a helper that runs
  under `sandbox-exec` with a minimal profile (`file-boundary.ts` in the sandbox plugin builds it, `core/src/file-boundary.ts` runs it):
  `allow default`, `deny file-write*` on the keep-out folders, `allow file-write*` on the child's own roots inside them. The kernel decides by
  the real path at the moment of the call, so a link swapped in after the check, a link in the middle of the path or a rename race writes
  nothing. The path check of `rules.ts` still runs first and gives the readable refusal; the kernel is what holds if the check is wrong.
  A write the kernel refuses says so ("closed by the sandbox ... keeps out of <folder>"). Reads stay on the native filesystem. The parent
  session and ordinary sessions (no family record) are not wrapped and write natively.
- The helper gets an empty environment (`LC_ALL`, `PATH=/usr/bin:/bin`, nothing of the server's: no provider keys) and names every program by
  its absolute path, so nothing planted on the server's `PATH` runs in it. Paths are arguments of the shell, never part of its text.
- The family record that cannot be read puts the helper in fail-closed mode: everything is denied but the child's own roots and the temp
  directories, the same as the shell. A folder name the profile cannot hold (a line break or NUL in a root) is refused with that reason.
- `move` follows the local driver: into an existing directory, a link at the destination is replaced and not followed, a directory at the
  destination is replaced only if it is empty (the empty one is removed first, so that step is not atomic).
- **Cost.** About 16 ms per write end to end (`sandbox-exec` adds about 5 ms, the rest is the shell helper) against 0.3 ms natively, only in sub-sessions
  and only on the write. A long-lived helper per profile was not needed.
- **The formatter runs under the session's profile.** Automatic formatting is off by default. When a user turns it on, the formatter runs
  code the session may have written: a JavaScript formatter config (`prettier.config.js`, `.prettierrc.js`) or a plugin in `node_modules`.
  Outside a profile that code would act with the server's own rights, so the formatter is started as
  `sandbox-exec -f <profile> <formatter> …`, with the profile the session's shell commands run under (`forProcess` in `engine.ts`, which
  builds it with the same function as the shell hook): writes only in the worktree, its extra folders, the temp folders and the caches,
  nothing in `$MOLLY_HOME`, in a sub-session's keep-out folders, in `.git` internals or in the files that load code later; the credential
  paths (`~/.ssh`, …) unreadable; the ssh agent and the other sockets and the server's port closed; the keychain denied. Sub-sessions are
  no exception any more: the formatter formats what they wrote, under their profile. In short, the formatter runs as the session's shell
  does, in every permission mode: in Bypass it gets the profile a Bypass shell command gets.
  - **Plan mode.** Plan mode's profile is read-only, so a formatter could only fail there. It is not started (`readOnly` in
    `ProcessSandbox.confine`): the file stays as written and the log has a debug line, not an error.
  - **Which settings.** A formatter does not know which agent wrote the file, so it takes the strictest settings of the top level and of
    every agent (`resolveEvery`, then `strictest`): network off if any agent has it off, `ask`/`on` if any agent has the sandbox on. It is
    never the widest. A file the user approved outside the session's folders cannot be written by the formatter, the same as by a
    shell command: the formatter exits non-zero, the log says so, and the file stays as the tool wrote it.
  - **Sandbox off.** Only the user's own `config.json` with `mode: "off"` for every agent turns it off. Then the formatter runs as before,
    with the server's environment, the way a shell command runs then. Bypass and Auto are permission modes: the sandbox stays on in them,
    and so does the formatter's profile.
  - **Fail closed.** Where no profile can be built (not macOS, the worktree is the home directory, a folder name the profile cannot hold,
    `sandbox-exec` missing) the formatter does not start. The log has a warning with the reason (`formatter not run: the sandbox cannot be
    applied`) once per session, and a debug line for every later file; nothing fails, and the file stays as written. **On Linux and
    Windows automatic formatting therefore does not work at all**, even when it is turned on; Settings → Safety says so in its "not
    sandboxed yet" notice.
  - **Environment.** The formatter gets `PATH`, `HOME`, `USER`, `LOGNAME`, `TMPDIR`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TERM`, `SHELL` and what its
    own config sets (`BUN_BE_BUN` for prettier), never the rest of the server's environment: no provider key, no registration, no token.
    `PATH` is the server's, because the formatter is a node or bun tool of the project.
  - **Cost.** `sandbox-exec` adds about 21 ms to a spawn (measured on an M-series Mac with this profile, which is larger than the
    sub-session file helper's: 0.8 ms for `/usr/bin/true` plain, 22 ms under the profile; `bun -e ""` 3 ms and 24 ms). Building the profile is
    about 9 ms per call (32 ms the first time, which also runs `git rev-parse`), so about 30 ms per formatted file against a formatter run
    that takes ten times that. The profile file is written once per distinct profile (`$MOLLY_HOME/sandbox/profiles/process-<hash>.sb`).
  - **Checked with the real tool.** prettier 3.10 with a `prettier.config.js` that writes a file in the home directory: outside the profile the
    file appears and the source is formatted; under the profile the write fails with `EPERM`, no file appears, and the source is still formatted.
    `packages/core/test/formatter.test.ts` runs the same shape against a stand-in formatter on every change,
    `packages/core/test/formatter-session.test.ts` drives it through the write and patch tools of a sub-session (so a tool that stops
    passing its session fails it), and
    `packages/plugins/molly-sandbox/test/process-sandbox.test.ts` covers the profile.
- **Gaps that remain:**
  - **A hard link made before the profile existed.** Seatbelt cannot create a link to a denied file inside the profile, but a hard link
    that already exists (for instance `mine/hl` made from outside to `parent/a.txt`) is the same file and is writable through any name.
    The path check does not see it either. Do not hard-link the parent's files into a child's folder.
  - **Other writers** that do not resolve their target through `FileAccess.resolve` with a session still run in the server process and rely
    on the path check.
  - **An escape the person approved on the card runs without a profile**, by design: it is the way out of the sandbox, and the card
    says so. (An escape a permission mode granted still runs under the boundary profile, on macOS.)
  - **Linux and Windows.** There is no backend. With `mode` `ask` or `on` the shell is refused rather than run unprotected unless the
    person gave `runWithoutBackend` (see "Systems without a sandbox"). An escape a mode granted (Bypass) lifts nothing there, since there
    is no boundary profile to leave in place: the command is an ordinary one, refused without the consent. The file tools there fall back to the path check, which is a hint (the check and the write are two
    steps, so a background process of the child can swap a directory for a link between them, widest in Manual mode while a card waits).

**Escapes the sandbox can't close**

- **`packed-refs`, other refs and the object store, in a linked worktree.** A session in a linked worktree cannot rewrite the loose ref of a
  branch another worktree has checked out, nor move the directories around it, but git keeps `packed-refs` in one file it rewrites in place, and a
  file rule cannot tell one line of it from another. A branch of another worktree that lives only there can be moved with one line written
  straight into the file (or `git update-ref`), and `git gc --auto` packs refs by itself. Closing `packed-refs` and `packed-refs.lock` was tried: a
  commit then prints `Unable to create '.../packed-refs.lock'`, and `git branch -D`, `git tag -d`, `git gc` and `git pack-refs` fail in the
  session's own worktree. The price is too high and the file is left writable. The same goes for refs no worktree has checked out and for the
  object store: a child can add objects and move other branches, and it can also **delete** them: `rm -rf` under the parent's `.git/objects` leaves
  the parent's repository with missing blobs (`git fsck` reports them), and `git update-ref -d` removes a branch nobody has pushed. Closing this
  cannot be done without breaking `gc` and `prune`. Anything the parent has not pushed to a remote is at the child's mercy, so push what matters
  before starting a sub-session that shares the repository. What is closed is another worktree's own `HEAD`, `index` and admin directory,
  and the checked-out branch as a loose ref.
- **In a linked worktree's session some git housekeeping is refused.** `git gc`, `pack-refs` and `maintenance` can print "cannot lock ref" or
  fail on `config` (the profile keeps `config` and `hooks` closed), and `git branch -d` and `-D` exit with code 0 but warn that they could not write the repository's `config` (the section of the deleted branch stays there). Commits,
  branches, `fetch` and `gc --auto` work.
- **Environment of other processes.** A sandboxed command can read the environment of other processes of the same user
  (except Apple platform binaries) with `sysctl(KERN_PROCARGS2)`, for example `/usr/bin/python3` with `ctypes`. Reproduced
  here against a non-platform process. Four profile rules were tried (`sysctl-read` of `kern.procargs2` and `kern.proc*`,
  `process-info*` for other targets) and none changes the result, so there is no profile fix. What this means: anything the
  harness or other tools keep in **their own environment** (provider API keys, the server password, tokens) is readable
  from a sandboxed command. `scrubEnv` only cleans the command's own environment. Keep such secrets out of long-running
  processes' environment (credentials in the harness database or a file the sandbox denies, not `ANTHROPIC_API_KEY=` in
  the shell that starts it), and turn the network off for agents that don't need it so a read can't leave the machine.
- **Relative file-tool paths after a `cd`.** The permission request doesn't carry the session's directory. The plugin
  tracks the directory the `cd` tool moved to, per session, and judges a relative path from both there and the worktree
  root; a path built in a way the plugin did not see (another `cd` route) is judged from the root only.
- **Signals and the clipboard.** `kill -0 <pid>` and signals to other same-user processes, and `pbpaste`, are not blocked.
- **Launching apps and jobs.** Starting `open`, `osascript`, `launchctl`, `crontab`, `at`, `sudo`, `ssh`, `defaults` and the like is denied by the profile
  (`process-exec`), and `lsopen` and `job-creation` are denied for framework calls; see "What closes what" in `security-boundary.md`, including
  what could not be verified (the `job-creation` effect) and what is not closed (a copied binary reaching launchd). The preferences daemon's
  Mach services (`cfprefsd`) are denied in every profile, so `defaults write` and `CFPreferences` calls write nothing; `git`, `bun`, `node`,
  `python3`, `curl`, `swift --version` and `xcodebuild -version` were checked to run with that deny, a full Xcode or Flutter build was not. The classifier's `launch-app`, `persistence` and `sudo` rules stay, as the message the agent reads and as the
  answer for a user-approved escape, which has no profile.
- **A mode change does not reach a running process.** A command started in the background (a dev server, `nohup …&`) keeps the profile
  it started with. Switching to Plan or back to Manual does not restrict or widen it; stop it first.
- **git can plant code-loading files through the index, a ref or the stash** (`git commit`, `stash pop`, `checkout`, `reset`, `merge`,
  `rebase` …). The profile blocks writing them into the worktree where it applies, and the classifier asks when `git-touch.ts` sees a
  matching path in what the command would change (a tripwire, not a boundary: it reads git's own listing before the command runs).
  When the profile refuses a write inside a command that still exits 0 (`git checkout`, `git reset`), the tool result carries the sandbox note
  instead of looking like a success.
- **The file tools of the main session are not sandboxed.** `edit`, `write`, `patch`, `read` and Code Mode's `Bun.write` run inside the core
  process. Only the upstream permission rules and this classifier (credential paths, `.opencode`, git hooks/config, home
  dotfiles, real paths through symlinks) guard them. An agent allowed to `edit` anywhere can edit anything the user can. The writes of a
  sub-session's file tools are the exception on macOS: they run under a profile (see Known gaps above).
- **A repository moved into the worktree.** `git init /tmp/x && git -C /tmp/x config core.fsmonitor '…' && mv /tmp/x
  <worktree>/planted` succeeds: the rename is one operation on a directory, and its `.git/config` is not checked. A git
  that later runs with its working directory inside `planted/` outside the sandbox (an IDE scanning for nested repositories,
  you typing `git status` there) executes the fsmonitor. A plain `git status` in the worktree root only lists `planted/`
  and does not trigger it. The profile can't close this and the sandbox can't delete `planted/.git`; treat unexpected new
  directories in a worktree, and nested repositories in particular, as untrusted.
- **Content the worktree carries out of the sandbox.** Anything a later, unsandboxed process executes from the worktree
  (`.husky`, `package.json` scripts, `Makefile`, `.vscode/tasks.json`, a `bin/` on `PATH`) is writable by a command.
  `.git/hooks`, `.git/config` and the `.git` entry are protected; those are not.
- **Writable shared directories.** The temp dirs and the caches are writable and shared with other processes: a command
  can leave a script in `/tmp` or poison a cache for someone else. Executables on `PATH` inside the caches are protected
  by default (`denyWrite`); other tool configuration inside them is not.
- **Reads are open by default.** Only `denyRead` paths are protected. Other secrets (a `.env` outside the worktree, a
  token in another tool's config dir) are readable, and with network on they can leave the machine. Turn the network off
  for agents that don't need it.
- **A writable directory that contains global git or shell config.** If the worktree sits under `~` and you add
  `writable` entries such as `~/.config`, then `~/.config/git/config` (aliases, `core.fsmonitor`, `core.sshCommand`) is
  writable and later runs outside the sandbox. Don't make `~/.config`, `~` or other config directories writable; add the
  specific cache directory instead, or put the config file on `denyWrite`.
- **Network is all or nothing**, no per-host allowlist. With network on, loopback services (including the opencode
  server's own API) are reachable. The harness's password and the process daemon's token sit in unreadable files and in
  the command's own scrubbed environment, **but not in the server process's environment**: `OPENCODE_SERVER_PASSWORD` in
  the environment of `opencode serve` is readable with `sysctl(KERN_PROCARGS2)` (see "Environment of other processes"),
  and with network on and loopback reachable that is a way out of the sandbox. Run the harness in service mode (password
  in `service.json`, which is denied) and turn the network off for agents that don't need it. Other local services are not
  protected.
- **The whole common git directory is writable** (a linked worktree shares it): `git branch -D`, `git gc --prune`,
  ref and object edits are possible for every worktree of the repository.
- **Resource limits.** Nothing bounds CPU, memory, processes or disk: a fork bomb or a command that fills `/tmp` is
  not stopped.
- **`.claude/`, `.agents/` and nested `opencode.json` / `.opencode` in the worktree are writable.** Agents, commands and
  skills loaded from them in later sessions can loosen upstream rules; only the root's `.opencode` and `opencode.json(c)`
  are protected, and the classifier asks before the `edit` tool touches those names anywhere.
- **`sandbox_escape` approves a command's text, not what it runs.** An approved `./deploy.sh` or `make` can be rewritten
  before it runs, because writing in the worktree is allowed. Approve only commands whose effect you can read from the text.
- **Project configuration still runs outside the sandbox.** The plugin can't be switched off from project config, but
  what a project config *starts* (local MCP servers, language servers, code of project plugins) is not a
  shell command and is not wrapped. (Formatters were on this list; they now run under the session's profile, above. The command that
  *decides* whether a formatter applies, such as `air --help` or `uv format --help`, still runs outside it, and `npm.which` may
  download prettier, oxfmt or biome when `package.json` names one.) The sandbox protects `.opencode` and `opencode.json(c)` in the worktree, and the
  classifier asks before the `edit` tool touches them, but a parent directory's config is out of reach.

- **"The user's own message" is "a user message nobody marked".** The Auto reviewer trusts user messages with no
  `metadata.source`. Code Mode's own prompts are stamped (`codemode`, in `codemode/prompt-stamp.ts`, tested against a real
  server), the sub-session briefs and messages, the goal loop and the judge mark theirs; the prompts the `subagent` tool and
  `session_start` write go to *child* sessions, whose first message is passed to the reviewer as an untrusted brief, and
  the memory-maintenance prompt goes to a session of its own. A new way for an agent to write a user message into the
  session it runs in would be a way to write its own authorization: any such route must set a `source`.
- **Auto sees the action, not what it will do.** A reviewer reads `./deploy.sh` as text, like `sandbox_escape`. The sandbox is
  what bounds it; Auto and Bypass do not widen the sandbox, and an escape they grant keeps the harness boundary only.

**Behaviour you will notice**

- **macOS only.** On Linux and Windows there is no backend yet, so with `mode` `ask` or `on` the plugin **refuses to run
  shell commands** (exit 126 and a message saying why) instead of running them unprotected, until the person allows it for
  that server (see "Systems without a sandbox"). The classifier applies either way. Planned: `bwrap` or Landlock on Linux.
- **A worktree that is, or contains, your home directory is refused** (with `mode` `ask`/`on`): "writes only in the
  worktree" would allow writes to your dotfiles. Open the session in a project directory.
- **`sandbox-exec` is deprecated by Apple** but is what Claude Code and Codex use on macOS; there is no replacement CLI.
- **Git writes that touch protected files fail** inside the sandbox: `git push -u` (writes branch config), `git remote add`,
  `git config`, `git worktree add`, `git init` (in the root, or anywhere under it), `git clone` and `git submodule add/update`
  into the worktree (they create a `.git` with a config). Clone into `/tmp` instead. `git push` over ssh fails (`~/.ssh` and the ssh-agent socket are denied), as does
  `git credential-osxkeychain` (the keychain service is denied unless `allowKeychain`). Use `sandbox_escape` or your own
  terminal.
- **Env scrubbing is broad** (`*_TOKEN`, `*_SECRET`, `*_PASSWORD`): tools that read their credentials from such variables
  stop working inside the sandbox.
- **Processes started earlier by someone else** (a dev server the user launched, a daemon) are outside the sandbox, and a
  command can talk to them over the network.

**Heuristics**

- **Attribution by command text.** `create.before` carries no session or agent, so a command is matched to the agent that
  asked for it by its exact text. If two agents run byte-identical commands at the same time, the stricter of their
  settings applies to both. A command that matches no agent (the user's own `!command`, an automation) follows the
  top-level settings. The core diff above removes this heuristic.
- **The rule table is a tripwire, not a parser.** Variables, `eval` of built strings, encoded payloads, scripts the agent
  wrote earlier in the session and trivial obfuscation (`c\url … | s\h`, `| /bin/b""ash`) defeat it, and the
  `curl | sh` rule in particular promises nothing; the sandbox is the backstop for commands, the upstream rules for tools.
- **A blocked command is detected by its error text** (`operation not permitted`), so a tool that swallows the error
  gets no hint.
- **The classifier sees only `shell`, `edit`, `read`, `webfetch` and `sandbox.escape` requests.** Other tools (MCP,
  subagents) are left to the upstream rules.
- **Commands go to the classifier model.** With `classifier.model` set, gray-case commands are sent to that provider, so
  don't point it at one you wouldn't show your shell history to. Off by default.
