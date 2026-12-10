# Release notes

What changed in each Molly release. Download a release from [GitHub Releases](https://github.com/mollykitten/molly/releases) and install it as [Install](getting-started/install.md) shows.

## 0.4.0

Molly now updates itself, and projects replace environments. **Updating from 0.3.x needs one manual install: download the new DMG and replace the app. After that, updates arrive on their own.**

- **Automatic updates.** Molly checks GitHub Releases at start and every six hours, downloads a new version in the background and asks you to restart with **Restart** or **Later**. The first update after a manual install downloads the whole app. Switch the check off in **Settings → About → Updates**. See [Update](getting-started/install.md#update).
- **Projects replace environments.** Extra folders, worktree, branch, model and effort now live in the settings of a project. Edit them in **Settings → Projects** or with **Project settings…** in the menu of a project's group in the sidebar. **Where to start a new session** picks the last project or **Default Project**. See [Settings](settings.md#projects).
- **A better sidebar.** Drag its edge to set the width. **Archive** lists archived sessions and brings them back. A row's second line shows the branch and the plan's progress. **Kanban** is now an item of the sidebar instead of a Chat/Kanban switch.
- **Images stay in the chat.** Attached images remain visible in the history.
- **A question card that fits.** It is no longer cut off.
- **Lutheos effort levels** come from the provider's model list.
- **Cheaper sub-sessions and a clearer Team panel.** A sub-session of an Opus session can run on Sonnet or Haiku. A role at rest shows **Ready**, and a subscription shows tokens marked **subscription** instead of $0.00. See [Sub-sessions](concepts/sessions.md#sub-sessions).
- **Safer Bypass and Auto.** The approval card names the role that asks. Roles that only read can chain reading commands and redirect output quietly. Auto remembers your approvals for the whole session tree, does not ask about reading in temporary folders, and a bypass of the protections through quotes is closed. See [Permission modes](concepts/permission-modes.md#auto).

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
