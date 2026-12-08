# Where a session runs, and what tells you it finished

Three things for people who run several sessions in parallel: choose the folder or worktree when a session starts, see
it afterwards, and hear when a session needs you. Linked repos get buttons (see `linked-repos.md`).

## Choosing the place

The start screen's toolbar has one chip, the **place** (`QuietLocation` in `packages/app/src/quiet/location/place.tsx`, the
model in `adapter.ts`). There is no project chip: the project is whatever project the folder belongs to (a repository by
its git common directory, so clones and worktrees of one repository are one project; a folder without git is a project of
its own), so the server files the session under it and the sidebar groups it there. The popover has one list and, under
the chosen project, the choices for this session.

- **Projects**: the recent projects of every server, built by `recentPlaces` in `quiet/location/places.ts`; a search
  field shows above eight rows. Projects with sessions come first, then by name, then by server and path, so the order
  does not follow the servers' activity. A project row's hint is its full path from `~`, cut on the left when it does not
  fit (`hintClip: "start"` on the kit's `OptionList`), so projects in one folder show the part that tells them apart; with
  several servers the hint is the server name. A row of another project moves the draft to that project's folder
  (`PromptProjectControls.select`). **Choose folder…** opens the system folder picker and adds the folder as a project.
- **Worktree**: yes or no for this session, preset from the project's settings (see [projects.md](projects.md)). With no
  the session runs in the folder itself. With yes a branch and a folder are made for this session. *Branch* is empty by
  default; the name then comes from the task (`branchFromTask` in `packages/schema/src/molly-projects.ts`: the first words
  of the first line, lowercase, hyphens; numbered `-2`, `-3` when taken). A typed name is used as it is and checked
  against git's ref rules before anything is sent. The base is the project's saved branch, else its current one.
- **+N folders**: the project's extra folders. One can be left out for this session; adding a folder happens only in the
  project's settings.
- **Project settings…**: opens the project's editor (also Settings → Projects, and Project settings in the menu of the
  project's group in the sidebar).
The place a draft was in is kept in `localStorage` (`molly.place.last`: server, folder, worktree;
`quiet/location/last-place.ts`). **New session** and `/` open the next draft there, as long as the server is still
connected and still knows the folder. Opening a project from the sidebar takes that project's folder and keeps the last
worktree only when it was for the same folder. With "Where to start a new session" set to Default Project,
**New session** opens in `~/Documents/Default Project` instead. With several servers, `/` waits up to 2.5 s for the
last place's server while it is connected but still loading its projects, so a faster server does not take the draft
(`draftTarget` in `last-place.ts`). A draft that had to fall back elsewhere does not overwrite the remembered place
until the user picks a place in it (`markFallbackDraft`, `keepsFallback`).

Creating a worktree is `POST /api/worktree` with `newBranch` (new in `Worktree.CreateInput`): the core runs
`git worktree add -b <newBranch> <dir> <base>`. Without `newBranch` the worktree has a detached HEAD, as before. The
folder is named after the branch (`/` becomes `-`). It lives in the server's data directory, not next to the repo.

## Seeing it

A session in a worktree shows its branch in the top bar (`· ⑂ fix/vpn-timeout`) and its folder name at the end of its
sidebar row. A session in the project's own checkout shows nothing extra. The sidebar reads only the folder name; the
branch of every worktree is not read, because that would start each one on the server.

## Archiving

A session records the worktrees it made (`metadata["molly.worktrees"]`: folder and branch). Ending it (archive with ⌘⇧S, or
delete) offers to remove those, and only those: a worktree somebody made by hand is never offered. A recorded one is
offered when the server manages it, it is not the project's checkout, no other live session works in it or in a folder
inside it (every page of the session list is read), and `molly.worktrees.inspect` finds that HEAD is the branch it was made on,
nothing in it is ignored by git (`.env`, `node_modules`, local databases: `git worktree remove` deletes those without a
word) and no commit exists only there. When something is, the worktree stays and the dialog says what and why.

Removal is never forced on the first try: git refuses a tree with modified or untracked files, and the dialog then names the
folders, moves focus to Keep, keeps the red button inactive for a moment, looks at the folder again, and only then forces
what was refused, after a second confirmation with its own wording. The branch stays.

## Notifications

A system notification shows when the window is not focused, or the session is not the one on screen. It carries a
status ("Session finished", "Needs your approval", "Needs your answer", "Session failed") and the session's name, without
any prompt text, command or path. The name is a title the server made and it can echo the first prompt, so Settings →
Appearance → Notifications has "Show session names in notifications" (on by default); off, the body is a neutral line.
Clicking a notification opens the session. The Dock icon shows how many sessions wait for you (approval or an answer); with
several windows it is the largest of their counts. The other switches are: finished, needs approval or an answer, failed,
and a sound (off by default). Defaults are on for the three kinds; people who already changed any setting keep what they
saved.

## Sub-sessions

A sub-session records every worktree its start made in `molly.worktrees`, the main one and one per extra folder of its project,
so its archive dialog offers each of them with the check above. See [team.md](team.md). Every session in a linked worktree, a
sub-session's or one made here, is also kept from rewriting the other worktrees' `HEAD`, `index` and checked-out branches (see "Linked
worktrees and sub-sessions" in [sandbox.md](sandbox.md)).
