# Molly

**English** | [Русский](README.ru.md)

Molly is a desktop app for coding agents on macOS. The agents work in your projects, and you decide what they may do.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/site/en/images/session-dark.webp">
  <img alt="A Molly session with the sidebar" src="docs/site/en/images/session-light.webp">
</picture>

[Website](https://molly.kitten.software) · [Docs](https://molly.kitten.software/docs/en/) · [Документация на русском](https://molly.kitten.software/docs/ru/) · [Releases](https://github.com/mollykitten/molly/releases)

## What it does

- **A team in each session.** The main agent, the brain, plans and edits. It hands work to a scout, a researcher, an implementer, a verifier and a code reviewer, and asks an advisor on a different model for a second opinion.
- **Any model.** Connect one OpenRouter key, another provider, or your Claude subscription through the Claude Code you already have installed. Each role slot takes any model you connect.
- **Parallel sessions.** The brain can start sub-sessions for independent work. Each one gets its own worktree and branch, and reports back to the session that started it.
- **Git without leaving the session.** The header shows the branch, the pull request (GitHub) or merge request (GitLab) and its CI. Create a PR, ask Molly to fix CI, answer review comments or resolve conflicts. Merging stays a click only you make.
- **Five permission modes.** Manual, Accept edits, Plan, Auto (a reviewer model approves the routine) and Bypass permissions. You pick one per session.
- **A sandbox in every mode.** Shell commands run under macOS Seatbelt. They write only to the session's folders, temp and caches, and they can't read credential files. Bypass doesn't switch it off.
- **Rewind.** Take a session back to one of your messages, and the files the agent changed since then go back too.
- **Molly Design.** A canvas of HTML artboards opens next to the chat. Pin comments on elements, send them to the agent, then have Molly build the result in your code.
- **Memory.** Molly proposes skills and facts from your sessions. It keeps only what you approve.
- **Usage and spend.** See how much of a subscription window is left and what your API keys spent, and set a hard cap if you want one.
- **Your setup comes along.** Import your CLAUDE.md, agents, skills and MCP servers from Claude Code. Manage MCP servers, plugins and skills in Settings.
- **English and Russian UI.**

The [docs](https://molly.kitten.software/docs/en/) explain each feature.

## Install

Molly runs on Macs with Apple silicon (M1 or newer). There is no Intel, Windows or Linux build: the sandbox depends on macOS Seatbelt.

Molly is in private testing, and no public build exists yet. The first public DMG will appear on [GitHub Releases](https://github.com/mollykitten/molly/releases) and on [molly.kitten.software](https://molly.kitten.software).

Once you have a DMG:

1. Open it and drag **Molly** into **Applications**.
2. Start Molly and go through the first-run setup: [Install](https://molly.kitten.software/docs/en/getting-started/install/), [First run](https://molly.kitten.software/docs/en/getting-started/first-run/).
3. Connect a model: [Connect a model](https://molly.kitten.software/docs/en/getting-started/models/).

Molly keeps its own app identifier, folders and service port, so it runs next to an installed OpenCode without touching it.

## Build from source

You need macOS on Apple silicon, Node, and Bun 1.4.4 (the version pinned in `package.json`).

```bash
bun install --frozen-lockfile
bun run dev:desktop      # the Electron app in development mode
```

- [CLAUDE.md](CLAUDE.md): toolchain, running isolated from an installed OpenCode, tests and typecheck per package.
- [docs/molly/release.md](docs/molly/release.md): building and packaging the Molly app, and what sets it apart from OpenCode.
- [CONTRIBUTING.md](CONTRIBUTING.md): branches, commits and pull requests.

## Based on OpenCode

Molly is a fork of [OpenCode](https://github.com/anomalyco/opencode), the open source coding agent, covering both its server and its desktop app. Package names (`@opencode/*`) and the `opencode` binary inside the app still carry upstream's names, which keeps merges from upstream cheap.

Molly is not affiliated with Anthropic or with any model provider. Claude and Claude Code are trademarks of Anthropic.

## License

[MIT](LICENSE). The license file keeps OpenCode's copyright notice.
