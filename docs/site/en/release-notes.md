# Release notes

What changed in each Molly release. Download a release from [GitHub Releases](https://github.com/mollykitten/molly/releases) and install it as [Install](getting-started/install.md) shows.

## 0.6.0

Molly learns from your sessions and applies what she learns on her own, with a line in the session for every change and an Undo.

- **Molly improves on her own.** Skills and facts she learns from your sessions apply at once when they pass the checks. Each change shows a line under the reply (**Memory updated**, **New skill**, **Skill improved**) with **Undo** and a link to **Memory**. A change waits for your approval anyway when you already undid, edited or rejected something of that skill or fact. Turn **Let Molly improve on its own** off in **Settings → Safety → Self-improvement** to approve every change yourself; a new install asks during onboarding.
- **Skills keep their own files.** A skill can carry up to ten reference files next to its main text, and Molly adds or updates them instead of creating a new skill.
- **Project skills.** A skill learned in a project is used only in that project, and wins over a global skill with the same name.
- **Unused skills are archived, never deleted.** The curator marks a skill unused after 14 days and archives it after 30. **Memory** shows archived skills with **Restore**. Pinned and locked skills are left alone, and `/learn curator dry-run` lists skills that overlap.
- **A sidebar group's dots no longer cover its count.**

## 0.5.0

Molly can work on servers over SSH, and long sessions are easier to search and cheaper to resume.

- **Work on servers over SSH.** Add a machine in **Settings → Servers** and start sessions on it. Molly installs her own CLI there, downloaded from this release and checked against a hash pinned in your app, never an upstream package. The first connection asks you to trust the server's host key. A Linux server has no sandbox yet, so Molly asks once per server before commands run on it, and in **Manual** mode every command that does more than read asks first.
- **Find in session.** Press ⌘F to search the open conversation. The bar counts the matches, Enter and Shift+Enter step between them, and Escape closes it. A long session loads older messages as you scroll up.
- **A search result opens on its message.** A click on a result in the sidebar search takes you to the found message instead of the end of the session.
- **Idle sessions compact in the background.** A large context is summarized shortly before its prompt cache expires, so the next turn starts short and you never wait for it. It costs one summary request per idle period and follows your automatic compaction setting.
- **Signing identities with Keychain access on.** With **Keychain access** turned on, `security find-identity`, `find-certificate` and `find-key` pass, so Xcode sees your certificate. Other keychain commands ask. See [Sandbox](concepts/sandbox.md).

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
