# Security

## Reporting a vulnerability

Report vulnerabilities privately through GitHub: open the [Security tab](https://github.com/mollykitten/molly/security) of this repository and choose **Report a vulnerability** ([direct link](https://github.com/mollykitten/molly/security/advisories/new)). Don't open a public issue or pull request for a vulnerability.

Include:

- the Molly version or commit (Settings → About shows the version);
- what an attacker can do, and from which position (an agent's shell command, a file tool, an MCP server, a project's config, another local process);
- the steps or a proof of concept that reproduces it;
- whether you found it on a packaged app or on a development build.

We answer in the advisory thread, keep you posted while we work on a fix, and credit you in the advisory unless you ask us not to.

A report that an AI tool wrote and nobody checked costs us time to sort out. Verify the issue yourself before you send it.

## Supported versions

Molly is in private testing and has no stable release line yet. Only the latest build from `molly-base` gets security fixes.

## Threat model

Molly runs coding agents on your Mac, as your user. An agent can run shell commands, edit files, fetch web pages and call MCP servers. Molly treats the agent, and everything the agent steers, as untrusted: a model can be prompt-injected, and some models refuse nothing.

What Molly is designed to stop:

- **Shell commands escaping the sandbox.** On macOS, every shell command of an agent runs under a Seatbelt profile. It may write only to the session's folders, the temp folders and declared caches, and it can't read credential locations. Permission modes (Manual, Accept edits, Plan, Auto, Bypass permissions) decide what asks you first; the sandbox and the classifier's denials hold in every mode, Bypass included. Details: [docs/molly/sandbox.md](docs/molly/sandbox.md).
- **An agent approving its own requests.** Molly's local server has trust gates that only you may open. An agent must not reach the server's API: the password is new on every launch, never in an agent's environment, hidden from the sandbox, and the server's port is closed to sandboxed commands. Details: [docs/molly/security-boundary.md](docs/molly/security-boundary.md).
- **A sub-session writing outside its own worktree** into its parent's folders.

A way around any of these is a vulnerability we want to hear about.

## Out of scope

| Report                                                                                                                                                                 | Why                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| A gap that [sandbox.md](docs/molly/sandbox.md) ("Known gaps") or [security-boundary.md](docs/molly/security-boundary.md) ("What is closed, what is not") lists as open | It's documented. A new way to exploit it, or one with more impact than the docs describe, is in scope.                          |
| The sandbox on Linux or Windows                                                                                                                                        | Molly ships for macOS only; the Seatbelt sandbox doesn't exist elsewhere.                                                       |
| You turned the sandbox off                                                                                                                                             | Only your own `~/.molly/sandbox/config.json` can set `mode: "off"`, and Molly warns when it does.                               |
| Data sent to the model provider you connected                                                                                                                          | That provider's own policies cover it.                                                                                          |
| An MCP server, plugin or skill you installed                                                                                                                           | Molly loads what you choose to trust. Plugins run inside the server process.                                                    |
| Your own config files                                                                                                                                                  | You control them; editing them isn't an attack. A project's config that an agent or a cloned repository can change is in scope. |
| Bugs in upstream OpenCode that Molly doesn't change                                                                                                                    | Report those to [OpenCode](https://github.com/anomalyco/opencode/security). If Molly makes one worse, report it here.           |
