# Git and pull requests

Molly shows the branch of a session and its pull request (PR) or merge request (MR) in the session header, runs the usual Git steps from buttons, and merges only when you click. This page also covers the **Changes** tab and the terminal.

![The branch and pull request chip in the session header](../images/git-pr-light.webp){ .shot .only-light }
![The branch and pull request chip in the session header](../images/git-pr-dark.webp){ .shot .only-dark }

## The branch and PR chip

The header always shows the branch of the session's folder (**Branch** and its name). Once a PR is attached, a chip next to it shows the number (`#57` on GitHub, `!212` on GitLab), the state (**Draft**, **Open**, **Merged**, **Closed**), the CI result and whether the PR merges cleanly. For a merged or closed PR, CI and mergeability are hidden.

Click the chip, or the branch when there is no PR, to open the **Git** popover. In the sidebar, a session with a PR shows `#N` and a colored dot: red when CI fails or there are conflicts, yellow while CI runs or was skipped, gray for a draft.

Words follow the host. GitHub says "Pull request", "CI" and "Checks"; GitLab says "Merge request" and "Pipeline".

## Attach a PR

A session gets its PR in one of two ways:

1. You link it. In the popover, paste a link or a number in **Link a pull request** (**Link a merge request** on GitLab) and press **Link**. A number is read against the `origin` of the session's folder.
2. The agent opens it. When the agent runs `gh pr create` or `glab mr create` from the session's branch, Molly attaches the result if the session has no PR yet.

Molly also suggests a PR it finds for the branch (**Found on this branch**). **Unlink** removes the attachment, and a later agent command does not bring it back.

## Commit, create a PR, fix problems

The popover offers the actions that fit the current state. Each one sends a fixed message to the agent as if you wrote it.

| Button | Shown when | What the agent does |
|---|---|---|
| **Commit** | always | Commits. It does not push. |
| **Create PR** (**Create MR**) | no PR yet, or the PR is finished | Opens a draft. It does not merge. |
| **Fix CI** | CI fails | Reads the failing jobs itself and pushes a fix to the branch. |
| **Address comments** | open comments or discussions, or changes requested | Works through them and pushes to the branch. |
| **Resolve conflicts** | the PR has conflicts | Resolves them and pushes to the branch. |

The message names the PR by number and repository. It does not carry text from CI or reviewers: the agent reads that itself and treats it as untrusted. The agent does not force-push, and on a default or protected branch (`main`, `master`, `dev`, `release*`) it stops and asks.

## Checks, reviews and readiness

With a PR attached, the popover lists **Checks** (**Pipeline** on GitLab) with a link to each run, **Reviews and comments**, approvals (for example **Approvals: 1 of 2**) and, on GitLab, open discussions. When the PR cannot merge yet, a line says why: the pipeline has not finished, it needs more approvals, open discussions must be resolved, the branch needs a rebase, it is still a draft, or the project's merge rules block it.

**Checks skipped** is a separate state. It does not count as passed, so Molly does not offer **Merge…** (on GitLab it does when GitLab itself reports the request as mergeable).

While a session has an open PR, the window checks its status every so often and tells you once about a new CI failure, a conflict, new comments, or a merge or close. Failed CI goes to notifications under **errors**, comments under **finished**. The window must be open for this: a closed app follows nothing.

### Fix CI automatically

The popover has a **Fix CI automatically** switch for the session. It is off until you turn it on. When CI fails on a new commit, the agent starts a turn to fix it, up to three times for one run of failures.

## Merge

**Merge…** appears only for an open PR that is not a draft, merges cleanly and has passing checks. It opens a confirmation such as **Merge #57 into main?** with a method: **Squash and merge**, **Create a merge commit**, **Rebase and merge** (**Fast-forward merge** on GitLab; GitLab projects limit the methods). Press **Merge** to confirm.

Only your click merges. Molly checks the PR again at that moment and merges the exact commit you saw. The agent has no merge tool, and the [sandbox](../concepts/sandbox.md) asks before commands such as `gh pr merge` or `glab mr merge`.

## The next-step box

Under the last message of a turn, a **Next step** box shows a short summary and, when the decision is yours, one question with up to two buttons. A button is either an app action (**Commit**, **Create PR**, **Fix CI**, **Merge** and so on) or a reply that goes to the agent as your message. An action that does not fit the current PR state is removed. A reply button is never a permission to push, merge, deploy or delete.

## Connect GitHub and GitLab

Molly keeps no token. It uses the `gh` and `glab` login already on your computer, and there is no field for a token.

1. Install `gh` (GitHub) or `glab` (GitLab).
2. Sign in in a terminal: `gh auth login --hostname github.com` or `glab auth login --hostname gitlab.com`.
3. Open **Settings → Forges** and press **Check** next to the host. The **Sign-in** column shows **Signed in**, **Not signed in** or a note that the tool is not installed.

github.com and gitlab.com are built in. Molly picks the host from the folder's remote: github.com is GitHub, gitlab.com is GitLab, a host from **Settings → Forges** uses its type, a name containing `gitlab` is treated as GitLab, and anything else as GitHub Enterprise.

For a self-hosted GitHub Enterprise or GitLab, use **Add a host** on the same page: enter the host (`git.example.com` or `host:port`), pick the **Type**, and press **Add**. Then sign in with `glab auth login --hostname git.example.com` (or `gh`). A host name often says nothing about the server, so set the type yourself. A port is accepted for GitLab only. For a host with a port, run `GITLAB_HOST=host:port glab auth login`.

GitLab is supported. A GitLab served under a sub-path (`https://corp/gitlab/…`) is not.

!!! soon "Coming soon"
    A background review of a pull request that has not merged yet.

## The Changes tab

Open **Changes** from the inspector (**Full diff**) or from the **+** menu. The scope switch has **Session** (every agent turn since your first message), **Last turn**, **Working tree** (uncommitted work) and **Branch** (everything that differs from the default branch). View it as **Unified** or **Split**.

![The Changes tab with a split diff](../images/changes-light.webp){ .shot .only-light }
![The Changes tab with a split diff](../images/changes-dark.webp){ .shot .only-dark }

- Select lines to write a comment. It goes to the composer as an `@file:line` attachment and is sent only when you send the message.
- **Revert file** puts one file back after a confirmation. The question depends on the scope: as it was before the session, before the last turn, as in the last commit, or as on the default branch. A file the agent created can be deleted in **Session** and **Last turn**.
- **Revert change** puts back a single change after **Put these lines back?**. It works while the file is still as the diff shows it and is UTF-8 text.
- While the agent works, reverting is refused: **The agent is still working. Stop it, then revert.**
- Without a repository the tab offers **Create Git repository**.

## The terminal

Press **+** and choose Terminal, or use **New terminal**. It is a real terminal in the session's folder, one tab per terminal. Search with `++cmd+f++` on macOS and `++ctrl+shift+f++` elsewhere. Links open with `++ctrl++`, `++cmd++` or `++shift++` plus click.

The agent does not read your terminal. Select output and choose **Send selection to chat** to put it in the composer; you send it yourself.
