# Preview servers

A project can name its dev servers in a launch file. An agent starts one by name, reads its output and stops it, and the page
opens in the session's browser pane next to the chat. The person sees the servers in the **Servers** section of the right
panel and can open or stop each one.

Code: the plugin `molly.preview` (`packages/core/src/plugin/molly/preview.ts`, file reader in `preview-config.ts`), the RPC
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
  tags; the shell service is one per folder, so a project lists and stops only its own servers. The plugin's scope also stops
  them when it closes; in the packaged app, after the app and its service exited, the port was closed and the process gone.
- The approval is keyed by the project folder the files are read from, so two worktrees of one repository are approved
  apart.
- Ready means the port accepts a connection on `127.0.0.1` or `::1`. `preview.start` waits up to 20 s and returns the output
  tail when the server exits first; the panel keeps watching for 2 minutes.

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
  pane the **Open** button uses the system browser.
- The lines about the files (unreadable, a symlink, an ignored key) come from the server in English.

## Tests

- `packages/core/test/plugin/molly/preview-config.test.ts`: the reader (quoting, ignored keys, bad values, both files,
  symlinks, the home folder, the hash).
- `packages/core/test/plugin/molly/preview-rpc.test.ts`: on the real plugin host: no file, approval pinned to the hash, a
  stale hash, an edit asking again, `.claude` gated like `.molly`, and the agent's start refused before approval and with the
  sandbox off; with the sandbox on the server starts, is listed as ready, and stops.
- `packages/gui-plugins/src/inspector/quiet-servers.test.ts`: the section model. Lab stories: `Quiet/Servers`
  (`packages/app/src/quiet/servers.lab.tsx`).

## Not covered

- Starting a server from the panel. Only an agent starts one; the person approves, opens and stops.
- `env`, `cwd`, `autoPort`, `preLaunchTask` and other keys of Claude Code's format.
- A remote machine: the sandbox does not wrap commands there, so a start is refused.
- Linux and Windows: the sandbox has no backend there yet, so a start is refused.
