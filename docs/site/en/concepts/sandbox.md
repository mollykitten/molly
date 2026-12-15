# Sandbox

Every shell command an agent runs goes through a sandbox. The sandbox limits where a command can write, what it can read and what it can reach, whatever permission mode the session uses. It is built in, always on, and a project config cannot turn it off.

!!! note "macOS only"
    The sandbox exists on macOS today. This page describes how it works there.

## What it limits

- **Writing.** A command can write only inside the session's worktree, the temp folder, cache folders (such as `~/.bun`, `~/go`, `~/.gradle`, `~/.pub-cache` and Xcode's DerivedData), extra folders of the project, and the git folders a linked worktree needs. Even inside those folders, `.git`, git hooks and config, `.opencode/` and `opencode.json` are not writable.
- **Reading.** Some places are never readable (see below).
- **Network.** On by default. You can turn it off for agents, and then local servers are blocked as well. Outgoing connections to Molly's own server port are always closed, so an agent cannot call the server's API.
- **Keychain.** Commands cannot read the system keychain or connect to Docker and SSH agent sockets. With **Keychain access** turned on in Settings, they can use it, and `security find-identity`, `find-certificate` and `find-key` pass whatever the sandbox setting of the agent. Reading passwords, dumping, exporting or changing the keychain then asks (in Bypass it is allowed).
- **Environment.** Variables that look like secrets, such as `*_API_KEY`, `*_TOKEN`, `*_SECRET` and `*_PASSWORD`, are removed from the command's environment. A tool that needs such a token does not get it unless you let the command leave the sandbox.

## Protected paths

Under **Never readable** the Safety page lists places no command can read, among them:

- `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.kube`, `~/.netrc` and Docker's config
- tokens of `gh`, `gcloud` and `kitten`
- `.npmrc`, `.git-credentials` and `.pypirc`
- the shell history
- Keychains, and the profiles of Chrome, Firefox, Safari and other browsers
- Molly's own database and auth file

Key files such as `*.pem`, `*.p12`, `*.pfx` and `*.keystore` inside the session's own folders ask you first. Outside those folders, or in places that hold credentials, they are refused.

## Cards that ask once

When an action needs your answer, a card appears under the last message, and the **Kanban** board in the sidebar lists it under **Waiting for you**.

| Card | Buttons |
| --- | --- |
| **Run a command** or **Permission required** | **Allow once**, **Always for** the scope, **Deny** |
| **Risky action** (a rule flagged it, with the reason) | **Allow once**, **Deny** |
| **Leave the sandbox** | **Run once outside**, **Deny** |

**Leave the sandbox** appears when the brain asks to run one command without the sandbox. It runs once, within 10 minutes, and the rules still apply. Role agents such as `scout` or `implementer` cannot leave the sandbox at all: what would ask them becomes a refusal with a reason.

## What always holds

Rules refuse these actions in every mode, Bypass included:

- `curl … | sh` and similar
- recursive delete outside the worktree, and `rm -rf` of the worktree itself
- force-push or delete of `main`, `master`, `dev`, `develop`, `trunk`, `release*` and `prod*`
- access to credential files, the keychain and Molly's sandbox folder
- wiping disks

Other actions ask you instead: any other force-push, `rm -r` on a path that depends on a variable, edits to `opencode.json`, publishing packages (`npm publish`, `docker push`), `sudo` and your production hosts from **Production hosts**. A cheap model can look at commands the rules cannot read, such as `eval`, `base64 -d` or `ssh`. It can only make the verdict stricter.

An agent cannot approve its own request, change its mode or edit trusted files. See [Permission modes](permission-modes.md) for what each mode answers on its own.

## Log of decisions

**Settings → Safety → Recent decisions** lists what the sandbox and the rules decided: time, verdict, rule, command and agent. Filters show **All**, **Asked**, **Denied** and **Escapes**. Verdicts are **Asked**, **Denied**, **Allowed**, **Escape allowed** and **Escape refused**. Refusals are logged too. Molly keeps the log in a file on your computer, and secrets are masked in commands.

## Settings

![Safety settings](../images/settings-safety-light.webp){ .shot .only-light }
![Safety settings](../images/settings-safety-dark.webp){ .shot .only-dark }

Open **Settings → Safety** (see [Settings](../settings.md)).

| Setting | What it does |
| --- | --- |
| **Network** | Commands can reach the network. Turning it off also blocks local servers. |
| **Keychain access** | Commands cannot read the system keychain or connect to Docker and SSH agent sockets. |
| **Writable folders** | Shows where commands can write: the worktree, the temp folder and the caches. |
| **Never readable** | Shows the places commands can never read. |

The table of agents has a row for **Agents you talk to**, **Role subagents** and **Other agents**, each with **Off**, **Ask** or **On**. Turning the sandbox off for a class asks you to confirm.

!!! warning "Run commands without the sandbox"
    **Settings → Developer** has **Run commands without the sandbox**. It turns the sandbox off for every agent after a confirmation. Leave it off unless a command cannot run otherwise.
