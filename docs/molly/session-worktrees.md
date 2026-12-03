# Where a session runs, and what tells you it finished

Three things for people who run several sessions in parallel: choose the folder or worktree when a session starts, see
it afterwards, and hear when a session needs you. Linked repos get buttons (see `linked-repos.md`).

## Choosing the place

The start screen's toolbar has two chips: the project, and the **place**. The place chip opens a popover with three options.

- **Current folder**: the project's own checkout (the default).
- **New worktree**: a branch and a folder made for this session. *Branch* is empty by default; the name then comes from
  the task (`branchFromTask` in `packages/app/src/new-session/workspace/plan.ts`: the first words of the first line,
  lowercase, hyphens; numbered `-2`, `-3` when taken). A typed name is used as it is and checked against git's ref rules
  before anything is sent. *From* is the project's current branch unless one is picked from its branches.
- **Existing worktree**: any worktree the server knows for the project, listed by folder name.

Creating a worktree is `POST /api/worktree` with `newBranch` (new in `Worktree.CreateInput`): the core runs
`git worktree add -b <newBranch> <dir> <base>`. Without `newBranch` the worktree has a detached HEAD, as before. The
folder is named after the branch (`/` becomes `-`). It lives in the server's data directory, not next to the repo.

## Seeing it

A session in a worktree shows its branch in the top bar (`· ⑂ fix/vpn-timeout`) and its folder name at the end of its
sidebar row. A session in the project's own checkout shows nothing extra. The sidebar reads only the folder name; the
branch of every worktree is not read, because that would start each one on the server.

## Archiving

Archiving a session (⌘⇧S) offers to remove its worktree when the server manages it, it is not the project's checkout and
no other live session uses the folder. The removal is never forced: if git refuses because of uncommitted work, the
dialog says the changes would be lost and asks again with a different button. The branch stays. Deleting a session has
no Quiet entry point yet; when it gets one it should call `worktreeToOffer` too (`quiet/location/cleanup.tsx`).

## Notifications

A system notification shows when the window is not focused, or the session is not the one on screen. It carries a
status ("Session finished", "Needs your approval", "Needs your answer", "Session failed") and the session's title,
nothing else: no prompt, command or path. Clicking it opens the session. The Dock icon shows how many sessions wait for
you (approval or an answer); with several windows it is the largest of their counts. Switches are in Settings →
Appearance → Notifications: finished, needs approval or an answer, failed, and a sound (off by default). Defaults are on
for the three kinds; people who already changed any setting keep what they saved.
