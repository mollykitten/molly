# Git and pull requests in a session

Like the Code tab of Claude's desktop app, in the Quiet look. A session can be tied to a pull request (a merge request on GitLab); the window shows it, watches it, and offers the actions that fit.

## What the window shows

- **Header.** The branch of the session's folder, always. With a pull request, a chip beside it: `#57`, its state (draft, open, merged, closed), CI (running, passing, `N failing`) and whether it merges (conflicts, blocked). A finished pull request drops CI and mergeability. Checks that were all skipped or cancelled are their own state ("Checks skipped"), not a pass: no Merge is offered and the server refuses it.
- **Popover** (click the chip, or the branch when there is no pull request). With a pull request: title and branches, the actions that fit (Fix CI, Address comments, Resolve conflicts, Merge…), the checks with their links (on GitLab: the pipeline, its jobs by stage), the reviews and comments (on GitLab: discussions, resolved or open), what blocks a merge and the approvals, the Auto-fix switch, Open on GitHub/GitLab, Refresh, Unlink. A merge request reads "MR !212", a pull request "PR #57"; the words come from the forge (`MollyGit.terms`) and the chip carries the forge's mark. Without one: Commit, Create PR, and a field to link one by link or number.
- **Review.** While the pull request is open, an independent model reads each new head commit in the background; the chip shows how many notes it left and the popover lists them (Fix, Post, Dismiss). See `docs/molly/pr-review.md`.
- **Sidebar.** Any session with a pull request, not only a sub-session, carries `#N` with a dot for the worst thing about it.
- **Next-step box** under the last message: a recap and, when the decision is the user's, one question with one or two buttons. The agent fills it with the `wrap_up` tool. A button is an app action (Commit, Create PR, Fix CI, Address comments, Resolve conflicts, Merge) or a reply, which goes back to the agent as the user's own message. The first button is the agent's pick. An action that makes no sense for the pull request as it is now is left out.

### Reply buttons

A reply button is sent as the user's own message, with `metadata.source = "molly.git.reply"`, and the bubble in the conversation says it was a button. It is not consent to anything that needs a permission: a classifier or an Auto mode reviewer must read such a message as a pick among the agent's own offers, never as approval of a push, merge, force or publish. `wrap_up` refuses a reply label that words one of those (and delete, deploy, overwrite, release): the agent has to use an app action (create_pr, merge) or ask in the chat. (The Auto mode reviewer is in another change; when it lands it must honour the source mark.)

## How a session gets a pull request

- The user links one: a link, or a number read against the folder's `origin`. Only a pull request on github.com, gitlab.com, a host in Settings → Forges or the folder's own remote host can be linked, so a link cannot send `gh` or `glab` (and the login they carry) to a host somebody else chose; on the folder's own host (an Enterprise or self-hosted one) only the person's explicit link counts, and only when `gh auth status --hostname` (`glab` likewise) says the tool is signed in there. A link whose path is of the other forge (`github.com/.../merge_requests/5`) is refused.
- The agent opened one: the link printed by a completed command that **starts** with `gh pr create` or `glab mr create` (not words in `echo`, `rg`, a quote or a comment), in the repository the folder pushes to, from the branch the session is on (not from a fork), and only when the session has no pull request yet. It is never tied automatically on a host other than github.com, gitlab.com and the hosts in Settings → Forges (the folder's own remote host stays link-by-hand). The window never replaces a tie, and the server refuses a pull request from another branch or repository. **Unlink holds**: the server remembers the pull requests a session was untied from (ten at most), so the agent's own command does not tie them again, in this window, another one, or after a reload; linking it again by hand forgets that.

## The actions

Every button except Merge and the review's Fix sends a fixed message as the user's own (`MollyGit.actionPrompt`). It names the pull request by number and repository, and carries nothing the pull request, its CI or its reviewers wrote; the agent reads those itself, with the tools, where they are tool output and untrusted. Commit does not push. Create PR opens a draft and does not merge. Fix CI, Address comments and Resolve conflicts push to the branch and do not force-push or merge.

**Merge is the user's click.** It opens a confirmation (squash, merge commit or rebase) that holds this pull request at this commit. The server looks at the pull request again and refuses when the session's pull request or its head commit is not what was confirmed, and merges only an open, mergeable pull request whose checks passed, pinned to that commit (`--match-head-commit` on GitHub, `sha` on GitLab), never with auto-merge, "merge when the pipeline succeeds" or administrator rights. On GitLab the confirmation offers only what the project's merge settings allow (merge commit, fast-forward, squash as the project says) and the server refuses any other method. The agent is not given a way to merge, and the sandbox rules ask before the usual ways to do it: `gh pr merge` and `glab mr merge|accept` (flags anywhere before the subcommand), the API calls that merge (a merge or rebase endpoint, the repository's `merges` endpoint, a write to a protected branch's ref, GraphQL merge and auto-merge mutations), an API call whose body is read from a file or a variable (the text cannot tell what it does), defining an alias (it can hide a merge), and a `git push` that names a protected branch or, with no branch named, would push the protected one that is checked out. These are text checks, not a boundary: a program that builds the call at run time is not seen, and the user's own aliases that already exist are not read. The action prompts tell the agent to stop on the default or a protected branch, and the system prompt says merging is the user's.

## Watching

While a session is tied to an open or draft pull request the window asks for its status, the open session every round and the others (their sidebar marks) every fourth, 45 seconds apart at first, stretching ×1.6 while nothing changes (up to 5 minutes), doubling after a failed look (up to 10), and not at all while the window is hidden; coming back to the front looks again at once. The server remembers the last look and says what is news, once: a failing CI per head commit, a conflict, more comments, merged, closed. The first look after linking is not news. News becomes a notification (the #37 mechanism: only the status and the session's name, silent while the user is looking at the session), and the shared Notifications switches apply: failures follow "errors", comments follow "finished".

**Auto-fix**, per session, off by default, turned on only by the user's own switch: when the CI of a new head commit fails, the window sends the "fix CI" message, at most three times for one run of failures (an attempt is counted only after the message really went; the count starts again only when CI passes or the user changes the switch: a fix whose CI is still running, or has no checks yet, does not give the attempts back). It acts only in a window that is open.

## Security

- `gh`, `glab` and `git` run with an argument list, never a shell. Every value is a number, a name that passed `MollyGit.validRepo` / `validHostname` (no leading `-` or `.`, no `..`), a 7–64 hex commit, or a constant. `gh` gets `--repo` that always names the host (`github.com/o/r`), so `GH_HOST` cannot redirect it. `glab` is called as `glab api` with a URL-encoded project path and `GITLAB_HOST` set by the server on every call (the person's own value is overridden), so neither the folder's `.git/config` nor the environment decides where a call goes.
- molly reads no token and keeps none: the tools use their own login. Settings → Forges shows only whether `gh`/`glab` is signed in on each host, with the command to sign in; there is no token field. The environment the tools get has the server's credentials removed.
- The RPC (`molly.git`) is the window's: it is not on Code Mode's route list (tests), and a shell command that names it is refused with a reason (a text check, not the boundary; `docs/molly/security-boundary.md`). Binding, Auto-fix, Merge and the review's Post and Fix are the user's clicks (the review's RPC methods are out of Code Mode's reach too).
- The background review (`docs/molly/pr-review.md`) is the one place where a button sends text a model wrote about somebody's diff: Fix puts the ticked notes in an escaped `<untrusted_review_notes>` block with `metadata.source = "molly.review.fix"`, so the Auto mode reviewer (which reads only messages with no `source`) never takes it for the person's words.
- What the tools print is untrusted: titles and comments are cut to a length, control characters removed, links must be `https://`; the window shows them as text.
- `$MOLLY_HOME/git/prs.json` is written only by the plugin (temporary file and rename, mode 0600), inside `$MOLLY_HOME`, which the sandbox treats as a protected store. A damaged file is moved aside (`prs.json.damaged-<time>`), and a file that cannot be read is an error, not an empty list. A session id is checked in every call. `$MOLLY_HOME/git/hosts.json` (the self-hosted hosts added in Settings → Forges, at most 50) follows the same rules: only the plugin writes it, every hostname (with an optional `:port`) passes `validHostname`.

## Where it is

| What | Where |
| --- | --- |
| Contract, parsers, state machine, polling rhythm, action prompts, `wrap_up` limits | `packages/schema/src/molly-git.ts` |
| Forge adapters (GitHub over `gh`, GitLab over `glab api`), host list | `packages/core/src/plugin/molly/forge/`, `git-hosts.ts`; GitLab's pure half (mapping, parsers) in `packages/schema/src/molly-gitlab.ts` |
| Runner facade (`gh`, `glab`, `git`) | `packages/core/src/plugin/molly/git-cli.ts` |
| File, plugin, RPC, `wrap_up` tool, permission hook | `packages/core/src/plugin/molly/git-store.ts`, `git.ts` |
| Merge rule in the sandbox | `packages/plugins/molly-sandbox/src/rules.ts` (`merge-pr`) |
| Window: state and polling, chip and popover, box, sidebar | `packages/app/src/quiet/git/`, `quiet/session/screen.tsx`, `quiet/adapter/nav.ts` |
| Fake `gh`, `glab` and fixtures | `packages/schema/test/fixtures/git/` (GitLab's are shaped after GitLab's API documentation, not recorded from a live host) |
| Settings → Forges | `packages/app/src/quiet/settings/forges*.ts(x)` |
| Tests | `packages/schema/test/molly-git.test.ts`, `packages/core/test/plugin/molly/git-cli.test.ts`, `git-rpc.test.ts`, `packages/core/test/codemode/api-policy.test.ts`, `packages/app/src/quiet/git/view.test.ts`, `packages/app/e2e/regression/quiet-git.spec.ts`, `quiet-gitlab.spec.ts` |

## Known limits

- GitLab: the merge request, its discussions, approvals, project merge settings and the head pipeline's jobs are read through `glab api`. Discussions and jobs are read up to 5 pages of 100; a longer list is shown as a part (the popover says so). A project that needs a rebase first shows as blocked (reason `rebase`); Molly does not rebase. Self-hosted GitLab under a sub-path is not supported. The GitLab adapter has been exercised on fixtures and a fake `glab` only, and the format of `glab api -i` and its exit codes are taken from documentation: no live read of a real GitLab host was made in the change that added it.
- Review comments come from `gh pr view --json comments,reviews`: inline review-thread comments are counted only through their review's text.
- Auto-fix and news need a running window; a closed app does not watch.
- A repository that needs a merge queue may turn a merge into auto-merge on the server's side; `gh pr merge` does that by itself.
