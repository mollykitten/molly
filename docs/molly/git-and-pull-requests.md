# Git and pull requests in a session

Like the Code tab of Claude's desktop app, in the Quiet look. A session can be tied to a pull request (a merge request on GitLab); the window shows it, watches it, and offers the actions that fit.

## What the window shows

- **Header.** The branch of the session's folder, always. With a pull request, a chip beside it: `#57`, its state (draft, open, merged, closed), CI (running, passing, `N failing`) and whether it merges (conflicts, blocked). A finished pull request drops CI and mergeability.
- **Popover** (click the chip, or the branch when there is no pull request). With a pull request: title and branches, the actions that fit (Fix CI, Address comments, Resolve conflicts, Merge…), the checks with their links, the reviews and comments, the Auto-fix switch, Open on GitHub/GitLab, Refresh, Unlink. Without one: Commit, Create PR, and a field to link one by link or number.
- **Sidebar.** Any session with a pull request, not only a sub-session, carries `#N` with a dot for the worst thing about it.
- **Next-step box** under the last message: a recap and, when the decision is the user's, one question with one or two buttons. The agent fills it with the `wrap_up` tool. A button is an app action (Commit, Create PR, Fix CI, Address comments, Resolve conflicts, Merge) or a reply, which goes back to the agent as the user's own message. The first button is the agent's recommendation. An action that makes no sense for the pull request as it is now is left out.

## How a session gets a pull request

- The user links one: a link, or a number read against the folder's `origin`.
- The agent opened one: the link a completed `gh pr create` or `glab mr create` printed in its latest turn, when it is in the repository the folder pushes to. A link in any other command, or in another repository, is not the session's.

## The actions

Every button except Merge sends a fixed message as the user's own (`MollyGit.actionPrompt`). It names the pull request by number and repository, and carries nothing the pull request, its CI or its reviewers wrote; the agent reads those itself, with the tools, where they are tool output and untrusted. Commit does not push. Create PR opens a draft and does not merge. Fix CI, Address comments and Resolve conflicts push to the branch and do not force-push or merge.

**Merge is the user's click.** It opens a confirmation (squash, merge commit or rebase), the server looks at the pull request again, and only an open, mergeable pull request whose checks passed is merged, pinned to the commit that was seen (`--match-head-commit` / `--sha`), never with auto-merge or administrator rights. The agent does not merge: `gh pr merge`, `glab mr merge` and a `gh api` merge call always ask in the sandbox rules (`merge-pr`), and the system prompt says so.

## Watching

While a session is tied to an open or draft pull request the window asks for its status, one pull request after another, 45 seconds apart at first, stretching ×1.6 while nothing changes (up to 5 minutes), doubling after a failed look (up to 10), and not at all while the window is hidden; coming back to the front looks again at once. The server remembers the last look and says what is news, once: a failing CI per head commit, a conflict, more comments, merged, closed. The first look after linking is not news. News becomes a notification (the #37 mechanism: only the status and the session's name, silent while the user is looking at the session), and the shared Notifications switches apply: failures follow "errors", comments follow "finished".

**Auto-fix**, per session, off by default, turned on only by the user's own switch: when the CI of a new head commit fails, the window sends the "fix CI" message, at most three times for one run of failures (the count starts again when CI passes or the user changes the switch). It acts only in a window that is open.

## Security

- `gh`, `glab` and `git` run with an argument list, never a shell. Every value is a number, a name that passed `MollyGit.validRepo` / `validHostname` (no leading `-` or `.`, no `..`), a 7–64 hex commit, or a constant. `--repo` is always passed.
- molly reads no token and keeps none: the tools use their own login. The environment the tools get has the server's credentials removed.
- The RPC (`molly.git`) is the window's: it is not on Code Mode's route list (tests), and a shell command that names it is refused with a reason (a text check, not the boundary; `docs/molly/security-boundary.md`). Binding, Auto-fix and Merge are the user's clicks.
- What the tools print is untrusted: titles and comments are cut to a length, control characters removed, links must be `https://`; the window shows them as text.
- `$MOLLY_HOME/git/prs.json` is written only by the plugin (temporary file and rename, mode 0600).

## Where it is

| What | Where |
| --- | --- |
| Contract, parsers, state machine, polling rhythm, action prompts, `wrap_up` limits | `packages/schema/src/molly-git.ts` |
| Runner (`gh`, `glab`, `git`) | `packages/core/src/plugin/molly/git-cli.ts` |
| File, plugin, RPC, `wrap_up` tool, permission hook | `packages/core/src/plugin/molly/git-store.ts`, `git.ts` |
| Merge rule in the sandbox | `packages/plugins/molly-sandbox/src/rules.ts` (`merge-pr`) |
| Window: state and polling, chip and popover, box, sidebar | `packages/app/src/quiet/git/`, `quiet/session/screen.tsx`, `quiet/adapter/nav.ts` |
| Fake `gh` and fixtures | `packages/schema/test/fixtures/git/` |
| Tests | `packages/schema/test/molly-git.test.ts`, `packages/core/test/plugin/molly/git-cli.test.ts`, `git-rpc.test.ts`, `packages/core/test/codemode/api-policy.test.ts`, `packages/app/src/quiet/git/view.test.ts`, `packages/app/e2e/regression/quiet-git.spec.ts` |

## Known limits

- GitLab is read through `glab mr view -F json`: CI is the head pipeline as one check, and comments are a count; no check list or comment text.
- Review comments come from `gh pr view --json comments,reviews`: inline review-thread comments are counted only through their review's text.
- Auto-fix and news need a running window; a closed app does not watch.
- A repository that needs a merge queue may turn a merge into auto-merge on the server's side; `gh pr merge` does that by itself.
