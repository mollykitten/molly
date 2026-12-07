# Preview servers

A project can name its dev servers in a launch file. An agent starts one by name, reads its output and stops it, and the page
opens in the session's browser pane next to the chat. The person sees the servers in the **Servers** section of the right
panel and can open or stop each one.

Code: the plugin `molly.preview` (`packages/core/src/plugin/molly/preview.ts`, file reader in `preview-config.ts`, the stop and
sweep helpers in `preview-run.ts`), the RPC
`molly.preview` (`packages/schema/src/molly-preview.ts`), the panel section in `packages/gui-plugins/src/inspector/quiet/`
(`servers.ts`, `view.tsx`, wired in `renderer.tsx`).

## The launch file

`.molly/launch.json`, or `.claude/launch.json` in the project folder (the format Claude Code uses):

```json
{
  "version": "0.0.1",
  "configurations": [
    { "name": "web", "runtimeExecutable": "npm", "runtimeArgs": ["run", "dev"], "port": 5173 }
  ]
}
```

- Molly reads four keys: `name`, `runtimeExecutable`, `runtimeArgs`, `port`. Any other key (`env`, `cwd`, `autoPort`, ...) is
  listed under the section as ignored and never guessed at.
- A name has letters, digits, `-`, `_` and `.` (up to 64). The port is an integer from 1024 to 65535. Up to 20
  configurations, 50 arguments each, 64 KB per file.
- The executable and every argument are shown on the approval card as they are, so they hold no control character (a line
  break would draw a second "command") and none of the characters that reorder or hide text (bidi marks and overrides,
  zero-width marks, line and paragraph separators). A tab and an empty argument are fine. A configuration with one is dropped
  and reported.
- Both files are read, `.molly` first. When both have a name, `.molly` wins and the other one is reported.
- Each argument is single-quoted before it reaches the shell, so nothing in it is expanded or split. The section shows the
  command exactly as it runs.
- The URL is `http://localhost:<port>`, built from the port. A file cannot name another address.

## Approval

A launch file runs commands, so nothing starts until the person approves it. The section lists every command, the file it came
from and its port, with one **Approve** button.

- The approval is pinned to the content: a SHA-256 of every configuration (source, name, executable, arguments, port).
  Any edit, to either file, asks again; a file that appears or loses an entry changes the hash too.
- Both files are gated. Claude Code treats `.claude/launch.json` as part of the project; Molly does not, because the file
  arrives with a clone and runs code. This is the stricter reading of "project files need approval", and it applies to
  `.molly/launch.json` as well.
- `approve` takes the hash the page showed and writes nothing when the files changed since (`stale`). The store is
  `$MOLLY_HOME/preview/trust.json` (`JudgeTrust`, one entry per project), outside what an agent can write. There is no agent
  tool and no slash command for approving, and `ExtensionsStore.reachesRpc` keeps agents away from the RPC.
- An approved sandbox escape does not reach a preview server. The sandbox ties an escape to a pending `shell` tool call with
  the same command; a start is not one. A test approves an escape for the launch command and the server still starts under the
  wrapper.

### What the approval does not cover

The approval pins **command lines**, not **what they run**. `npm run dev` runs whatever `package.json` says, `./dev.sh` runs
whatever that file holds, and a dev server loads the project's code. An agent that can write in the project (the sandbox
allows that) can change `package.json` or `dev.sh` after the approval, and the next `preview.start` runs the changed script.

- It is not an escalation. The changed script runs under the same sandbox as a `bash` command of the same agent, which could
  run the same thing directly. The sandbox, not the approval, bounds what a script can do.
- What the approval does buy: a launch file that arrives with a clone, or that an agent writes, does not run anything until the
  person has read its command lines. That is the whole claim. Do not read the card as a review of the code behind them.
- Decision (review of PR #76): the permission action `preview` stays without a separate prompt at each start. The barrier is
  the approval card. A prompt at every start would ask about the command line the person approved already, and an agent in the
  sandbox can run the same code with `bash` anyway. A rule of a session or an agent can still ask or deny the action.

## What runs, and where

- **Under the sandbox, proved before it spawns.** A server starts through the shell service like the shell tool does, so the
  sandbox's `shell.create.before` hook wraps it. That hook leaves a command alone when the sandbox is off, on a remote
  machine, and after an approved escape. The preview plugin passes a `before` step that runs after the hooks and refuses
  unless the shell is the sandbox's wrapper (`$MOLLY_HOME/sandbox/bin/...`). So with the sandbox off nothing from a launch
  file starts, and a per-agent setting does not change that: a start carries no agent, so the global mode decides.
  Turn the sandbox on in Settings to preview.
- Plan mode keeps the sandbox read-only and offline, so a start is refused there.
- The sandbox already denies outbound connections to the Molly server's own ports; a launch file that names one of them is
  refused as well. Other loopback ports stay open, so the pane (outside the sandbox) reaches the dev server.
- The working directory is the project folder. A project folder that is the account's home is refused, and the launch files are
  read from the project root only: not followed through a link (a symlinked file or `.claude` folder is refused), and not
  looked for in a parent. `~/.claude` is never read.
- Starting goes through the permission service as the action `preview`, with the command as the resource, so a rule of a
  session or an agent can ask or deny it. In the smoke run (the `build` agent, Manual mode) it started without a prompt, as a
  sandboxed shell command does. The person's approval of the launch file is the gate.
- The shell runs non-interactive (`-c`), so `PATH` comes from the Molly server. A tool that only a login shell puts on `PATH`
  (`npm` under some version managers) may not resolve; give `runtimeExecutable` as a full path then.
- A server is a background command of the shell service, tagged with its name and port. The panel builds its list from those
  tags; the shell service is one per folder, so a project lists and stops only its own servers. `stop` through the page
  refuses an id that is not tagged, so a shell command of another kind cannot be stopped this way.
- The approval is keyed by the project folder the files are read from, so two worktrees of one repository are approved
  apart.
- Ready means the port accepts a connection on `127.0.0.1` or `::1`. `preview.start` waits up to 20 s and returns the output
  tail when the server exits first. The panel keeps watching until the server ends: every 0.4 s for the first 2 minutes, then
  every 3 s, so a server that builds for ten minutes still opens in the pane when its port rises.
- Two starts of one name at the same time start one server: the second waits for the first and finds it running.
- A server the person stopped reads as **Stopped**, whatever code the signal left (143 for SIGTERM). A server that exits on
  its own with a non-zero code, or before its port ever answered, reads as **Failed**. The shell service gives the status
  `killed` both to a stop and to a process it lost (the daemon died), so a lost process also reads as **Stopped**.

## How long a server lives, and how to stop it

A preview server belongs to the project folder, not to a session. Closing or archiving a session does **not** stop it: the
other sessions of the project see it in their Servers list and use it. It ends when:

- the person presses **Stop** in the panel, or an agent calls `preview.stop` (SIGTERM, then SIGKILL after 3 s; the stop waits
  5 s for the shell to end, longer than that grace);
- the server process exits on its own;
- the plugin's scope closes and stops every preview server of that project. That happens when Molly's server stops, and also
  when the project's services are rebuilt (a settings or plugin change reloads them), so a reload ends a running dev server;
- the project is opened by a Molly that did not start the server. After a planned restart the process daemon keeps shell
  commands for the next server, and the shell service takes them back while it builds the project's services, before the
  plugin starts. Nothing in the new process tracks them, so the plugin stops them as it starts (the start-up sweep).

The sweep runs per project folder, when that folder is next opened. A project nobody opens after a planned restart keeps its
dev server until the daemon exits.

To stop one by hand when Molly cannot (the app is gone and the port is still busy):

```bash
lsof -nP -iTCP:<port> -sTCP:LISTEN   # the pid in the second column
kill <pid>
```

An emergency exit leaves nothing behind. Checked on the packaged app on macOS (2026-12-07) with a server on port 5199:
`kill -9` of the Molly service, and in a second run `kill -9` of the Electron main process. In both runs the pty daemon, the dev
server and the listening port were gone within 6 s. The daemon is bound to the connection of the service that owns it and
exits with it; commands survive only a planned handoff, and the start-up sweep covers that one.

## Agent tools (`preview`)

| Tool | Does |
|---|---|
| `preview.list` | Servers the file defines, whether the person approved it, which ones run. |
| `preview.start` | Starts one by name. Refused until approved, in plan mode, without the sandbox wrapper, on a busy port. |
| `preview.logs` | The last 8 KB of a running server's output. |
| `preview.stop` | Stops one. Only preview servers: a shell command of another kind cannot be stopped this way. |

## The panel

The **Servers** section appears when the project has a launch file or a server runs, and not otherwise.

- Files waiting for the person: the exact commands, each with its file and port, a note that servers start in the sandbox,
  **Approve**.
- Servers: state (Starting, Running, Stopped, Failed with the exit code), the address, **Open** and **Stop**. Ended servers
  stay in the list for a while so a crash does not vanish.
- When a server of the session on screen starts answering, the pane opens its address, if the session has a pane. Without a
  pane the **Open** button uses the system browser, but only when the Molly server is on this machine: `localhost` in the
  system browser is the person's machine, which is not where a remote server's dev server runs. For a remote server without
  a pane there is no **Open** button. (The pane itself browses through the server's network, so it works for both.)
- The lines about the files (unreadable, a symlink, an ignored key, a reserved port) travel as codes with their parts
  (`MollyPreview.Problem`) and the window words them in its language, English and Russian (`servers.problem.*`). The agent's
  `preview.list` gets the English sentence from `PreviewConfig.describe`.

## Tests

- `packages/core/test/plugin/molly/preview-config.test.ts`: the reader (quoting, ignored keys, bad values, line breaks, bidi
  and control characters in the executable and the arguments, both files, symlinks, the home folder, the hash, the problem
  codes).
- `packages/core/test/plugin/molly/preview-run.test.ts`: the start-up sweep with a fake shell service (stops the preview
  servers it found, leaves other shells alone, goes on past one that will not stop; the state an emergency exit leaves), the
  stop wait against the 3 s grace, and how an ended server is shown.
- `packages/core/test/plugin/molly/preview-wrapper.test.ts`: the sandbox's wrapper folder as the plugin recognises it: what
  the engine installs is accepted, a shell outside it is not, and the data folder is one rule for the plugin and the engine.
- `packages/core/test/plugin/molly/preview-rpc.test.ts`: on the real plugin host: no file, approval pinned to the hash, a
  stale hash, an edit asking again, `.claude` gated like `.molly`, a stop of a shell that is not a preview server refused, a
  Molly server port refused, and the agent's start refused before approval and with the sandbox off; with the sandbox on the
  server starts, is listed as ready, stops and reads as stopped, and two starts at once start one.
- `packages/gui-plugins/src/inspector/quiet-servers.test.ts`: the section model. Lab stories: `Quiet/Servers`
  (`packages/app/src/quiet/servers.lab.tsx`).

## Not covered

- Starting a server from the panel. Only an agent starts one; the person approves, opens and stops.
- `env`, `cwd`, `autoPort`, `preLaunchTask` and other keys of Claude Code's format.
- A remote machine: the sandbox does not wrap commands there, so a start is refused.
- Linux and Windows: the sandbox has no backend there yet, so a start is refused.
