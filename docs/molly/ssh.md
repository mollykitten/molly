# SSH machines

Adding an SSH machine installs Molly's own CLI there, starts it as a background service, and reaches it through an SSH tunnel. The remote machine needs `sh`, `awk`, `tar` and an SSH login. A release carries Linux x64 and arm64 (glibc and musl) and macOS arm64; another platform is reported as unsupported.

The code is `packages/gui-plugins/src/ssh/molly-remote.ts` (the remote scripts) and `bootstrap.ts` (their order). WSL setup is separate and stays off (`molly-gates.ts`).

## What the app verifies

The signed app ships `remote-cli.json` in its resources, written by the release build:

```json
{
  "version": "0.5.0",
  "baseUrl": "https://github.com/mollykitten/molly/releases/download/molly-v0.5.0/",
  "targets": {
    "linux-x64-baseline": { "file": "molly-cli-0.5.0-linux-x64-baseline.tgz", "sha256": "<64 hex>", "size": 123 }
  }
}
```

The archive's sha256 is checked before anything is unpacked or run:

- The remote machine downloads it with `curl` or `wget` and checks it with `sha256sum`, `shasum -a 256` or `openssl`.
- If it has no download tool or no sha256 tool, or the download fails, the desktop downloads the archive, checks its size and sha256, and sends it over SSH. A machine with a sha256 tool checks it again.
- That upload takes two calls: the first writes the install script into a `~/.molly/remote/.upload-*` directory, the second runs it with the archive on stdin. `ssh` hands the command to the login shell, and `csh` refuses a multi-line one.
- A wrong checksum fails the connection. Nothing is unpacked, run or retried by another route.

The manifest's `version` is the `OPENCODE_VERSION` the archives were built with: the installed binary must report it. A missing or invalid manifest, or one for another version than the app, only turns SSH off: a connection reports why.

## What is on the remote machine

| Path                                     | What                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------- |
| `~/.molly/remote/<version>/opencode`     | The CLI, one directory per version. Old versions are not removed.                  |
| `~/.config/molly/service.json`           | The service config. Created with `{"port": N}` only if missing, and never changed. |
| `~/.local/state/molly/service.json`      | The running service's registration, with its secret.                               |
| `~/.local/share/molly`, `~/.cache/molly` | The service's data and cache.                                                      |

`XDG_CONFIG_HOME` and `XDG_STATE_HOME` are honoured. Every command runs with `OPENCODE_DIR_NAME=molly` and the privacy settings the desktop app gives its own service. Every other `OPENCODE_*` from the machine's environment is unset first, so a profile written for an OpenCode there does not reconfigure Molly's service.

**Port.** `N` is 47474 plus the user id modulo 997, so users of one machine do not collide. The service listens on localhost.

**OpenCode on the same machine** is left alone: Molly does not look at `PATH` or `~/.opencode`, does not read `~/.local/state/opencode`, and never adopts, restarts or stops its service.

**Versions.** A service registers its version with its settings (`0.5.0+brand-molly.disable-free-models-1`). A packaged app accepts only that exact string; another version, or other settings, asks before the service is replaced. An app running its CLI from source takes any version with the right settings.

## Commands without a sandbox

Molly's sandbox works only on macOS. On a Linux server agent commands and formatters are refused until the person allows them for that server: the app asks in a new session, and the answer can be changed in Settings → Servers. It is stored on the server itself, as `runWithoutBackend` in `~/.molly/sandbox/config.json`, so each server and each account on it has its own. Plan mode refuses commands either way. Once allowed, Manual asks before every command that does more than read (`ls`, `git status` and the like go through; the card says there is no sandbox, and "Always for …" remembers the pattern it names), while Accept edits, Auto and Bypass let most commands run without a question: the default rules let shell commands through and only what the classifier flags raises a card. On macOS the sandbox bounds those commands; here nothing does. What the consent does and does not cover is in [sandbox.md](sandbox.md) and [security-boundary.md](security-boundary.md).

## Testing with a local archive

An unpackaged app reads the manifest and the archives from `OPENCODE_DESKTOP_REMOTE_CLI_DIR` and uploads them over SSH. A packaged app ignores it.

Build the CLI for the remote machine's platform (`packages/cli`), with `OPENCODE_CHANNEL=latest` and an `OPENCODE_VERSION`. Other channels read a different service config file, so the seeded port is not used. Then pack `package/bin/opencode` and `package/package.json` into `<name>.tgz`, and write `remote-cli.json` next to it with its `shasum -a 256` and size. `baseUrl` must still be a `https://github.com/…/` URL; it is not used.

```bash
OPENCODE_DESKTOP_REMOTE_CLI_DIR=/path/to/dir bun run dev:desktop
```

Keep the run isolated as in `CLAUDE.md`. A version already installed on the remote machine is not replaced: remove its directory after rebuilding an archive.

## Removing it from a remote machine

```bash
OPENCODE_DIR_NAME=molly ~/.molly/remote/<version>/opencode service stop
```

Without `OPENCODE_DIR_NAME` the CLI looks for OpenCode's service. Then remove `~/.molly`, and `~/.config/molly`, `~/.local/state/molly`, `~/.local/share/molly` and `~/.cache/molly` to delete the settings and the sessions too.
