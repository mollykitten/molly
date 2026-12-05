# The API boundary

molly's server has an HTTP API, and some of its endpoints are trust gates that only the user may open: `/link trust`, `/profiles trust` (the 16-hex approval), the approval of a project's MCP servers, the settings RPC `molly.settings`, the slash-command API, and `PUT /api/experimental/mcp/:server`, which starts any MCP server. An agent that could call the API could approve its own requests. This page says what stops it, and what does not.

The boundary used to be regexes over shell commands (`reachesCommandApi` in `links.ts`). A review showed that text checks are bypassable (`molly.ext''ensions`, a variable, a script file), so they are no longer the boundary. They stay as a second line that tells the agent why a request was refused.

## Threat model

**The attacker** is an agent, or anything an agent steers: its shell commands, its file tools, Code Mode scripts, MCP servers it configured or started, and all their children. It runs as the user's uid and can run arbitrary code. It may be a prompt-injected agent that is trying to approve its own trust request.

**What it must not do**: call the server's API, by `curl`, by `opencode api`, by a socket in a script, or by any other way.

**Not the attacker**: the user in their own terminal; the desktop app; plugins loaded into the server (they run in its process and are trusted); a process the user starts outside molly.

Same uid means a file mode cannot separate the agent from the user. Only a Seatbelt profile can, so the boundary has two layers, and each holds without the other for a process that is under the profile.

## Layer 1: a secret the agent cannot read

- The server's Basic password is the launch secret. A managed service (`serve --service`) creates a new one at **every launch** and never saves it (`packages/cli/src/server-process.ts`). A password saved by an earlier build in the service config is ignored and removed from the file at the next start (a warning is logged), an `OPENCODE_PASSWORD` / `OPENCODE_SERVER_PASSWORD` in the launcher's environment is ignored with a warning, nothing saves a generated one, and `opencode service set password` fails with that explanation.
- It lives in the server's memory and in the registration file `service*.json` in the state directory, created with mode `0600`. The desktop app, `opencode api` and the probe read it from there. `opencode service get password` prints the running service's secret from that file and fails when no service runs.
- It is **not** in any environment. The server deletes `OPENCODE_PASSWORD` and `OPENCODE_SERVER_PASSWORD` from its own `process.env` in every mode, so what it spawns cannot inherit them. On top of that, `scrubBoundaryEnv` removes `OPENCODE_PASSWORD`, `OPENCODE_SERVER_PASSWORD` and `OPENCODE_SERVER_USERNAME` explicitly at each place that builds an environment for an agent-facing process: the shell tool (before and after the `shell.create.before` hooks, `packages/core/src/shell.ts`), terminals (`packages/core/src/pty.ts`, the request's `env` included) and MCP stdio servers (`packages/core/src/mcp/stdio.ts`, which also removes them from the merge the spawner makes). Each path has a test that runs a real child process with the secret in the server's environment. The desktop's plugin host (`packages/desktop/src/main/plugin/host.ts`) passes a window's server credential to extension code in the main process as an object, never through an environment or an argument list.
- The comparison is constant-time: sha256 digests of the username and the password go through `timingSafeEqual`, and both are always compared (`packages/server/src/auth.ts`).
- The sandbox hides the registration file and the whole state directory from commands (`harnessPaths` in `packages/plugins/molly-sandbox/src/boundary.ts`, which follows `XDG_*` and `OPENCODE_DIR_NAME`). The file tools (`read`, `grep`, `glob`) run in the server's process, outside any profile; the permission rule `credential-file` denies them the same paths, and it is a `deny`, not an `ask`.
- A standalone server (the TUI's `serve --stdio`) gets its lease credential as the **first line of its stdin pipe**, not in its environment (`packages/cli/src/services/standalone.ts`, `server-process.ts`). A launcher that still passes `OPENCODE_PASSWORD` keeps working, but then the credential is in that process's environment, which a process of the same user can read. The Rust CLI is such a launcher (see below).
- Health and info are **not** exempt: the probe sends the secret from the registration file, and `GET /api/info` without credentials already answers 401.

**Migration for remote clients.** Anything that connected with a fixed password (a remote client, a script holding `OPENCODE_PASSWORD`, a pairing link's session) must read the running service's secret after each start, with `opencode service get password` or from the registration file. The old password does nothing.

**What a new secret per launch costs.** A restart revokes every pairing session and browser cookie, because their signing key derives from the password (`auth.ts`). A password can no longer be pinned for the service. Clients that hold the old secret reconnect through the registration file, as the desktop already does after a service replacement.

## Layer 2: no route to the port

Layer 1 does not help a process that can read the secret, or one that finds it some other way. So the profile also closes the port.

- Every shell command under the sandbox gets `(deny network-outbound (remote tcp "*:PORT"))` for each server port, **whatever the `network` setting says**. `*:` matches any host, so `127.0.0.1`, `localhost`, `::1`, `0.0.0.0` and the machine's LAN address are all covered; an isolated desktop service binds `0.0.0.0`, which a `localhost:` rule would not stop. Verified on macOS (the integration tests start a live "API" and a live neighbour).
- The ports come from two places, each time a profile is generated: the port the running server published after it bound (`server-process.ts` writes a `Symbol.for("molly.boundary.serverPorts")` set on `globalThis`, because the CLI does not import the plugin package), and every `service*.json` in the state directories of this user whose `pid` is a live process (another channel's service answers to the same trust gates; a stale file closes nothing). There is no list of default ports: a port nobody listens on is open.
- **Other loopback ports are untouched.** A dev server of the project on another port is reachable from the sandbox (tested with a live neighbour). The rule costs one thing: an outbound connection to a *remote* host on one of those ports is refused too.
- **MCP servers** are not shell commands and used to run with no profile at all. On macOS they now start through `/usr/bin/sandbox-exec -p <profile>` with a minimal profile: everything allowed, except reading the harness's own state and connecting to the server's port. The user's `denyRead` list is not applied, because an MCP server may need its own tokens. `MOLLY_MCP_SANDBOX=0` in the **server's** environment turns the wrapper off for a server that cannot run under `sandbox-exec`; the credential stays out of its environment either way.
- A Unix socket is not involved: the server listens on TCP only.

## Code Mode: `opencode://` is off, and a list when it is on

Code Mode's `fetch("opencode:///api/...")` does not go over the network. It calls the router in the server's process and adds the server's own credential there. Neither layer can close that door, so there are two things instead.

1. The `opencode_api` flag is **off in every build** now (`packages/core/src/flag/resolve.ts`). Only `OPENCODE_FLAGS=opencode_api` in the server's own environment turns it on: not config (a project can carry it), not `all`, not `all_flags`, not the local and dev default.
2. When it is on, a script reaches only the routes in **`packages/core/src/codemode/api-policy.ts`**: an explicit list, checked on the normalized path before any permission request (so an auto-allow cannot answer for it), closed by default, and what is checked is what is sent. Reads of the default model, agents, the session's own location, worktrees and VCS state, and of the **calling** session (its messages, context, diff, inbox); and `prompt`, `interrupt`, `compact`, `fork`, `wait` on the calling session only. Not the session list, not another session's content, not blobs, not the list of projects (it is every project of the server), not models and providers (their records carry `headers` and `body`, which may hold a credential), not a new session of the script's making (`parentID`, a permission set; `fork` stays because it copies the calling session with its own permissions) and not `generate` (a model call that spends quota). Out: every RPC route (`molly.extensions`, `molly.settings`, `molly.links`, `molly.git`, ...), the slash-command API, MCP management, terminals, PTYs and `persistent-pty`, `restore`, permission and form replies, automations, worktree and VCS changes, config, credentials, integrations, and any change to another session. Spellings that could be read two ways (`..`, `%2e`, `//`, `%2f`, `%25`, `\`, `;`) are refused outright. Only `accept`, `content-type` and `x-opencode-directory` headers pass. The folder a request names (`location[directory]`, the header) must be the session's own or inside it, compared after symlinks are resolved on both sides (a link inside the project that points at another repository does not pass; a `..` is refused), so a script cannot read another repository's diff. A `prompt` body may carry `text`, `metadata`, `delivery`, `resume` and `files` with `data:` URLs only and no `source`: the server reads a `file:` attachment with its own rights (`session/prompt.ts`), so that would hand a script any file the server can read, through the next `GET .../message`; `agents`, `skills` and unknown keys are refused. This is the one list: a session that needs to close or open a route for Code Mode changes `RULES` there and does not add another mechanism. Documented-but-refused routes (`POST /api/session/{id}/command`, automations, worktree writes, replies, `synthetic`, `model` and `agent`) are still in the generated opencode skill (`packages/core/script/generate-api-skill.ts`); the skill is shown only when the flag is on, and trimming it to this list is a follow-up. Handing work to **other** sessions through `prompt`, and creating sessions, is not possible from Code Mode; `agent()` is the way.

`fetch("http://127.0.0.1:PORT/...")` in Code Mode and the `webfetch` tool run in the server's process too, outside the profile, so the port rule cannot reach them. They refuse any host on a port from the same list (`packages/core/src/server-ports.ts`), at the first request and at each redirect. The registration files behind that list are read at most every two seconds. Code Mode's `fetch` passes only `method`, `headers` and `body` to the runtime: Bun's `proxy` (a way round the port rule), `unix` (any Unix socket, round the sandbox's `denySockets`), `tls`, `redirect` and `signal` are dropped. The `webfetch` tool builds its own request and takes none of them.

Code Mode can still run shell commands, and those go through the sandbox like any other.

## What is closed, what is not

| Path of an agent | Closed by | State |
| --- | --- | --- |
| Shell command under the sandbox, `curl` / `opencode api` / a script socket | port rule, unreadable secret, clean env | closed, for a shell the plugin has wrapped. It is wrapped once the plugin has loaded with the project's first request: a shell started through the API as the very first request of a fresh server ran unwrapped in a manual test, a shell tool call of a session is not affected |
| `opencode api …` from the sandbox | `service*.json` unreadable, port refused | closed (fails with a refused connection) |
| File tools reading the registration or the config | `credential-file` deny | closed |
| MCP servers (stdio) on macOS | `sandbox-exec` profile, clean env | closed |
| Code Mode `opencode://` fetch | flag off by default; when on, the route list in `codemode/api-policy.ts` | closed unless the user turns the flag on, and then limited to the list |
| Env of shell, terminal, MCP, and every other child of the server | the server deletes the variables; explicit scrub at the three agent-facing paths | closed |
| Shell command with `mode: "off"` in `$MOLLY_HOME/sandbox/config.json` | nothing at the profile level | **open**: the user chose to run unsandboxed |
| One approved `sandbox_escape` command | nothing, for that command | **open** for one command, and the secret it reads is valid until the service restarts |
| One `sandbox_escape` that a permission mode (Bypass, Auto) allowed, not the user | a generated profile that keeps `$MOLLY_HOME`, the harness's state and secrets unreadable and unwritable and the server's port closed (`engine.ts`, tested in `sandbox.integration.test.ts`) | closed for the harness; open for everything else, like an approved escape |
| The permission mode of a session (`molly.sandbox` RPC `setPermissionMode`, file `$MOLLY_HOME/sandbox/modes/<id>.json`) | plugin RPC route (not on Code Mode's list, pinned in `api-policy.test.ts`), launch secret and port rule for shells, the directory the sandbox write-protects, and the `permission-mode-api` rule as a second line | closed |
| Anything on a platform other than macOS | nothing: the sandbox has no backend, shell commands are refused, MCP servers start unwrapped | **open** |
| Formatter commands, the judge's verify commands, a worktree's start command, command interpolation, git hooks, `rg`, auth commands | clean env only: they run project code, or code an agent just wrote, without a profile | **open**: they can read the registration file and connect. Next step: run them through `wrapCommand` |
| Leaving the shell sandbox through LaunchServices or `launchctl` (`open`, `launchctl submit`), which the profile does not stop (`allow default`) and only the permission classifier's regexes catch | a regex, which is not a boundary | **open**: a process started by launchd is outside the profile, reads the registration and connects |
| Other molly servers of the same user: the TUI's `serve --stdio`, `serve --port N`, `bun dev serve` | their ports are in no registration file (only the service writes one), and being other processes, not in what this server published | **open for the port**: they share `$MOLLY_HOME`, so the same trust files. **The credential**: the TUI's server gets its lease through stdin now, so no environment holds it; `serve --port N` with `OPENCODE_PASSWORD` exported still has it in its environment, which a same-uid process can read (`ps eww` showed it in a manual run, and `docs/molly/sandbox.md` reproduced `KERN_PROCARGS2`) |
| The Rust CLI (`packages/cli-rs`, released by `release-cli-rs.yml` under `cli-rs-v*` tags; molly's desktop does not bundle it) | nothing: it keeps the upstream model, a password saved in the service config (`service_config.rs`) and `serve --stdio` started with `OPENCODE_PASSWORD` in the environment (`service/src/standalone.rs`). It could not be built or tested here (no Rust toolchain), so it was left as it is | **open**: used against a molly server it must read the registry like the desktop does; used as a launcher it puts a credential in an environment; `dev:live` and `cli-rs/script/live.sh` rely on the saved password |
| Remote tunnel (`service set remote`) | the secret only (a tunnel client connects from outside the machine, so no port rule applies) | layer 1 only |
| The server's own initial environment block | `delete process.env` clears the live environment, not the block the OS keeps at exec time | **verified, and harmless for the managed service**: with `OPENCODE_PASSWORD` exported in the launcher, `ps eww` showed it for the service and for Electron. The service ignores that variable and creates its secret itself, so what the block holds is only what the user exported. The only servers whose block can hold a real credential are those a user starts with `OPENCODE_PASSWORD` exported (see the row above) |
| A shell in the user's own terminal | by design: it is the user | open, and its environment is clean |
| MCP servers with `type: remote` | nothing needed: they run elsewhere | n/a |

## What closes what: the profile or a text rule

A text rule is a tripwire: it reads a command line or a path and can be written around. The profile is the kernel's, and does not read
the command. Which is which for the things the permission modes depend on (the tests are in
`packages/plugins/molly-sandbox/test/sandbox.integration.test.ts`, run on a real `sandbox-exec`):

| What | Closed by | Notes |
|---|---|---|
| Starting `open`, `osascript`, `osacompile`, `automator`, `shortcuts`, `launchctl`, `crontab`, `at`, `batch`, `sudo`, `ssh`, `defaults` | **profile**: `(deny process-exec …)` on each binary, in every sandboxed command and in the profile of an escape a mode granted | Checked on the exec, so `xargs open`, `find -exec`, `env`, `arch`, `script`, a Python `subprocess` and the like all fail; the shell's own message is `Operation not permitted`. A user-approved `sandbox_escape` has no profile: that is how a person gets these |
| LaunchServices called without a binary (a framework call from a program) | **profile**: `(deny lsopen)` | Verified here: `open` under it fails with error -54 where it launches the app without it |
| launchd jobs submitted by a framework call | **profile**: `(deny job-creation)` | The operation compiles, but its effect could **not** be verified on the machine this was written on (`launchctl bootstrap` failed there even with no sandbox). The exec deny above covers the command-line route |
| A *copy* of one of those binaries at another path | not closed by the exec rule (it matches paths) | The `lsopen` and `job-creation` operations are what remain for `open` and `launchctl` copies |
| Preferences written for a program by `cfprefsd` (`defaults write`, `CFPreferences` calls) | `defaults` exec only | A program that calls the preferences API itself is not stopped: the daemon, not the program, writes the plist. Accepted: the profile stops writes under the user's home anyway for everything but the daemon |
| An auto-granted escape using `ssh` | profile (`ssh` is denied there) | So `git push` over ssh needs the user's own approval at the card; https remotes work |
| Plan mode: writing a file, creating a directory, network | **profile**: a Plan session's shell runs with `(deny file-write*)` except the device nodes, and `(deny network*)` | The list of known reading commands in `isReadOnlyShell` is only what is not refused up front. `sort -o`, `uniq a b`, `git grep -O`, `python -c 'open(…,"w")'` run and leave nothing. With the sandbox switched off (Developer) Plan has only the text rules |
| Plan mode: the file tools | text rule: every `edit` is refused while the session is in Plan | The tools run in the server's process, so the profile does not apply |
| Hooks, task and settings files that run code later (`.husky`, `.githooks`, `.envrc`, `.vscode/{tasks,settings,launch}.json`, `.devcontainer`, `.idea`, `.claude/settings*.json`, `lefthook.yml`, `.mise.toml`, `.pre-commit-config.yaml`, `.opencode`, `opencode.json(c)`, `.git` hooks and config) written by a **command** | **profile**: a write-deny regex per session folder, case-insensitive | The shell classifier also asks (never answered by a mode) |
| The same files written by a **file tool** | text rule: `CODE_LOADING_NAME` on the path, its real path and, for a link, every place the link leads (a dangling one too); a link that loops or cannot be read is a question | Case-insensitive. Never answered by Auto, Accept edits or Bypass (Bypass refuses with a reason) |
| Reaching the server's API from a fetch | text rule: a `webfetch` naming the server's port is denied, any host name | The shell and Code Mode have their own layers above |

## The regexes

`reachesCommandApi` (`links.ts`) still refuses shell requests that name the slash-command endpoint, and PR #36 adds `reachesRpc` for `molly.extensions`. They stay as a second line, to tell the agent why it was refused. Their comments say that they are not the boundary. Rows in the table above that say a path is closed by the sandbox rely on the profile, not on them, except where the row says otherwise. Do not extend them to cover a bypass: close the bypass in the layers above.

## Where the code is

| What | Where |
| --- | --- |
| Launch secret, env deletion | `packages/cli/src/server-process.ts` |
| Constant-time comparison | `packages/server/src/auth.ts` |
| Env scrub, port rule, MCP profile, harness paths | `packages/plugins/molly-sandbox/src/boundary.ts`, `profile.ts` |
| Shell, terminal, MCP spawn sites | `packages/core/src/shell.ts`, `pty.ts`, `mcp/stdio.ts` |
| `opencode_api` flag, Code Mode route list | `packages/core/src/flag/resolve.ts`, `packages/core/src/codemode/api-policy.ts`, `codemode/fetch.ts` |
| Tests | `packages/plugins/molly-sandbox/test/boundary.test.ts`, `sandbox.integration.test.ts`; `packages/core/test/api-boundary.test.ts`, `mcp/api-boundary.test.ts`, `codemode/api-policy.test.ts`, `session-context-api.test.ts`, `flag.test.ts`; `packages/cli/test/service.test.ts`; `packages/server/test/auth.test.ts` |

A new place that spawns a process an agent can steer must clear the credential from its environment and, on macOS, start under `wrapCommand`. A new terminal opened by the desktop app for the user (PR #38) goes through `Pty` in core and gets the scrub; if it spawns a pty by itself in the desktop's main process, it has to scrub the same names.
