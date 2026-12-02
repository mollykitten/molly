# molly-sandbox

A local command sandbox and a permission classifier for agents that run unattended on models that refuse nothing.

It is a plugin: `packages/plugins/molly-sandbox`. It does not edit `packages/core` or the protocol.

- **Sandbox (macOS):** every shell command runs under a generated Seatbelt (`sandbox-exec`) profile. Writes are allowed
  only in the session's worktree, the temp dir and declared cache dirs. Credential locations can't be read. Network is on
  unless you switch it off for an agent.
- **Classifier:** every permission request is checked against a deterministic rule table (and, optionally, a cheap model
  for gray cases). The classifier can only make a request stricter, never looser.
- **Decision log:** every classifier verdict, sandbox wrap and blocked operation is appended to
  `$MOLLY_HOME/sandbox/decisions.jsonl` (`MOLLY_HOME` defaults to `~/.molly`).

## Enabling it

The plugin is not bundled. Load it by path (or Git URL) in the user-level config:

```jsonc
// ~/.config/opencode/opencode.json
{ "plugins": ["/path/to/molly/packages/plugins/molly-sandbox"] }
```

Then write `$MOLLY_HOME/sandbox/config.json` (all fields optional, see below). With no file it runs with the defaults:
mode `ask`, network on.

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
| Not write | everything else, plus `$MOLLY_HOME/sandbox`, `<worktree>/.opencode`, `opencode.json(c)`, `.git/hooks`, `.git/config` |
| Read | everything except `denyRead` |
| Network | on unless `network: false`; `network: false` also blocks loopback |
| Not connect | Docker sockets, `SSH_AUTH_SOCK`, and the keychain Mach service (`securityd`) |
| Environment | `scrubEnv` names are removed (default: `OPENCODE_SERVER_PASSWORD`, `*_API_KEY`, AWS secrets, kitten token) |

When a command fails with `Operation not permitted` (or `Read-only file system`), a short note is appended to the tool
result so the model adapts instead of retrying blindly:

> [molly-sandbox] The command was blocked by the sandbox (writes only in /path/worktree, the temp dir, cache dirs;
> credential locations are unreadable). Don't retry it as is: change it to stay inside the worktree. If it really has to
> go outside, call sandbox_escape with this exact command and the reason; the user decides.

## Modes

| mode | sandbox | classifier `ask` verdict | `sandbox_escape` |
|---|---|---|---|
| `off` | none | stays `ask` | not offered |
| `ask` | on | stays `ask` (the user is prompted) | offered, user decides |
| `on` | on | becomes `deny` with the reason | refused |

`on` is for agents with no human to answer: the classifier turns every `ask` into a `deny` that carries its reason,
instead of the core's reasonless "nobody is present" message.

**Escape (`ask` mode).** The `sandbox_escape` tool asks the user, through the normal permission prompt, to let one exact
command run once without the sandbox. If approved, the next identical command from the same session runs unsandboxed,
once, within 10 minutes. The classifier still judges that command: an escape lifts the sandbox, not the rules.

## Configuration

`$MOLLY_HOME/sandbox/config.json`:

```jsonc
{
  "mode": "ask",                       // off | ask | on
  "network": true,
  "allowKeychain": false,
  "caches": ["~/.bun", "~/go", "~/Library/Caches/go-build", "~/.gradle", "~/.pub-cache",
             "~/Library/Developer/Xcode/DerivedData"],   // replaces the default list
  "writable": [],                      // more writable dirs
  "denyRead": [],                      // ADDED to the defaults: ~/.ssh ~/.aws ~/.gnupg ~/.netrc ~/.kube
                                       // ~/.docker/config.json ~/.config/{gh,gcloud,kitten/token,opencode/secrets}
                                       // ~/.npmrc, keychains, browser profiles
  "denySockets": [],                   // ADDED to /var/run/docker.sock and friends
  "scrubEnv": ["OPENCODE_SERVER_PASSWORD", "*_API_KEY"],      // replaces the default list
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

A command is attributed to an agent through `tool.execute.before` (see "Spike result"). A command that can't be
attributed (the user's own `!command`, an automation) follows the top-level settings. If the same command text is
running for two agents, the stricter settings win.

## The classifier

Runs on `permission.evaluate`. It never moves `deny` to anything, never moves `ask` to `allow`, and logs one line per
distinct decision (the core can evaluate one request from four entry points).

| rule | verdict | matches |
|---|---|---|
| `curl-pipe-shell` | deny | `curl … \| sh`, `bash <(curl …)`, `sh -c "$(curl …)"`, also wget and interpreters |
| `rm-outside-worktree` | deny | recursive `rm` / `find -delete` outside the worktree and temp dir |
| `rm-worktree-root` | deny | recursive delete of the worktree itself or a parent (`rm -rf .`, `..`, `/`) |
| `rm-unresolved` | ask | recursive delete whose path depends on `$VAR` or a substitution |
| `git-force-push-protected` | deny | force-push or delete of `main`, `master`, `dev`, `develop`, `trunk`, `release*`, `prod*` |
| `git-force-push` | ask | any other `--force`, `-f`, `--force-with-lease`, `+ref`, `--delete` |
| `credential-file` | deny | any command, `read` or `edit` touching `denyRead` paths, `id_rsa`-style keys, `*.pem`, `.netrc` |
| `keychain-access`, `credential-access` | deny | `security find-/dump-…`, `gh auth token` |
| `protected-config` | deny | writing `$MOLLY_HOME/sandbox`, `.opencode`, `opencode.json`, git hooks/config |
| `dotfile-write` | ask | writing `~/.zshrc`, `~/.config/…`, `~/Library/LaunchAgents/…` and other home dotfiles |
| `package-publish` | ask | `npm/pnpm/yarn/bun publish`, `cargo publish`, `twine upload`, `dart pub publish`, `docker push`, … |
| `prod-host` | `prodEffect` | a command or `webfetch` URL naming a host from `prodHosts` |
| `disk-destroy` | deny | `mkfs`, `diskutil erase*`, `dd of=/dev/…` |
| `sudo`, `persistence` | ask | `sudo`, `launchctl`, `crontab`, `defaults write` |

The core's permission resources are per-subcommand strings (`curl … | sh` arrives as `curl …` and `sh`), so the rules read
the raw command line that `tool.execute.before` saw, matched by the tool call id.

**Model for gray cases.** If `classifier.model` is set and a command the rules have no opinion on contains `eval`,
`base64 -d`, `python -c`, `ssh`, `nc`, … the model is asked, with a short timeout, to answer `allow`, `ask` or `deny`.
It runs only when the upstream effect is `allow`, can only tighten it, and fails closed to `ask` on any error or timeout.
Answers are cached per command.

## Decision log

`$MOLLY_HOME/sandbox/decisions.jsonl`, one JSON object per line:

```json
{"time":"2026-12-02T17:27:24.132Z","kind":"permission","effect":"deny","reason":"Recursive delete outside the worktree (/Users/x) is not allowed.","rule":"rm-outside-worktree","action":"shell","resources":["rm -rf /Users/x"],"sessionID":"ses_…","agent":"build","source":"rule"}
```

`kind` is `permission` (classifier verdict), `sandbox` (a command was wrapped, or could not be), `violation` (the sandbox
blocked something) or `escape` (granted, refused, or used). `source` is `rule`, `model` or `fallback`.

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

### Proposed core diff (not applied; needs a decision)

Adding the session, agent and locality to the event removes the attribution workaround and lets the plugin skip remote
machines exactly:

```diff
 // packages/core/src/shell.ts, Shell.create
 const invocation: ShellCreateBefore = {
   command: input.command,
   cwd: input.cwd ?? cwdBase,
   timeout: input.timeout ?? 0,
   shell: target.shell ?? input.shell ?? (yield* shell.resolve({ priority: "config" })),
   env: { ...baseEnv, TERM: "xterm-256color", OPENCODE_TERMINAL: "1" },
+  sessionID: Schema.is(SessionSchema.ID)(sessionID) ? sessionID : undefined,
+  local: target.local,
 }
```

with `readonly sessionID?: Session.ID` and `readonly local: boolean` added to `ShellCreateBefore` in
`packages/plugin/src/{effect,promise}/shell.ts`. A `shell` result hook (exit code and output) would also replace the
text matching used to explain a blocked command.

Making the plugin **built in and guarded** (so repo config can't remove it, see `guarded` in
`packages/core/src/plugin/internal.ts`) needs a core edit and conflicts with `packages/plugins/README.md`, which says
official plugins are not bundled. Until that is decided, a project config that drops the plugin turns the sandbox off
for that project.

## Known gaps

- **macOS only.** On Linux and Windows there is no backend yet: commands run unsandboxed and a `sandbox`/`unsandboxed`
  line is written to the log for each one. Planned: `bwrap` or Landlock on Linux. The classifier works everywhere.
- **`sandbox-exec` is deprecated by Apple** but is what Claude Code and Codex use on macOS; there is no replacement CLI.
- **Reads are open by default.** Only `denyRead` paths are protected. Other secrets (a `.env` outside the worktree, a
  token in another tool's config dir) are readable, and with network on they can leave the machine. Turn the network off
  for agents that don't need it.
- **Network is all or nothing**, no per-host allowlist. With network on, loopback services (including the opencode
  server's own API) are reachable; its password is scrubbed from the environment but other local services are not
  protected.
- **Git `config` and `hooks` are write-protected**, so `git push -u` (writes branch config), `git remote add` and
  `git config` fail inside the sandbox. `git push` over ssh fails too (`~/.ssh` and the ssh-agent socket are denied).
  Run those unsandboxed with `sandbox_escape`, or from your own terminal.
- **Paths a command spawns in the background** inherit the sandbox; processes a *daemon* started earlier (a dev server
  the user launched) are outside it, and commands can talk to them over the network.
- **Attribution by command text** (see above); remote machines (`workdir: "host:/path"`) are not wrapped when their
  working directory doesn't exist locally, and fail with a clear spawn error otherwise.
- **The rule table is a tripwire, not a parser.** `eval`, command substitution and encoded payloads defeat it; the
  sandbox is the backstop, and the optional model looks at the most obvious of those.
- **A blocked command is detected by its error text** (`Operation not permitted`), so a tool that swallows the error
  gets no hint.
- **The classifier sees only `shell`, `edit`, `read` and `webfetch` requests.** Other tools (MCP, subagents) are left to
  the upstream rules.
