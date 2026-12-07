# Release notes

What changed in each Molly release. Download a release from [GitHub Releases](https://github.com/mollykitten/molly/releases) and install it as [Install](getting-started/install.md) shows.

## 0.3.0

The first public release of Molly. It runs on Macs with Apple Silicon and needs your own model access: an API key, or a Claude subscription through an installed Claude Code (see [Connect a model](getting-started/models.md)).

- **A team of agents.** The brain hands work to a scout, a researcher, an implementer, a verifier and a code reviewer, and asks an advisor model for a second opinion. See [The team](concepts/sessions.md#the-team).
- **Any model.** Connect OpenRouter, Anthropic, OpenAI and other providers with your own key, or your Claude subscription. Each role can run on its own model.
- **Parallel sessions.** The brain gives independent work to [sub-sessions](concepts/sessions.md), each in its own worktree, and reads their reports.
- **Git in the session.** The header shows the branch, the pull request (GitHub) or merge request (GitLab) and its CI. Molly opens a PR, fixes CI, answers review comments and resolves conflicts. You merge. See [Git and pull requests](guides/git.md).
- **Five [permission modes](concepts/permission-modes.md).** **Manual**, **Accept edits**, **Plan**, **Auto** and **Bypass permissions**, chosen per session.
- **A [sandbox](concepts/sandbox.md) in every mode.** Shell commands write only to the session's folders and can't open credential files such as SSH keys. Bypass keeps the sandbox on, but a command can leave it there without asking you (see [Bypass permissions](concepts/permission-modes.md#bypass-permissions)).
- **[Rewind](guides/rewind.md).** Take a session back to one of your messages, and the files go back with it.
- **[Molly Design](guides/design.md).** A canvas of HTML artboards next to the chat, with comments you pin on elements.
- **[Memory](guides/memory.md).** Molly proposes skills and facts from your sessions and keeps the ones you approve.
- **[Usage and spend](guides/usage.md).** See what each session cost and how much of a subscription window is left, and set a hard cap.
- **[Import from Claude Code](guides/claude-import.md).** Bring in CLAUDE.md, agents, skills and MCP servers.
- **English and Russian UI.** Switch it in **Settings → Appearance**.
