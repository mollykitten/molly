# Rewind to a message

Parity with Claude Code: go back to one of your own messages, and the conversation and the files return to how they were
before it, with the text of the message back in the message field. Nothing here is a new server feature. Upstream's
`session.revert` (stage, clear, commit) and Molly's per-step snapshots were alive in the core and the API; what was missing
was the Quiet UI on top of them.

## What you see

- **The action.** Hover one of your messages (or Tab into it) and a button appears beside the bubble: "Rewind to here".
  A screen with no hover shows it always. It is not offered on a message that is not delivered yet (the queue has its own
  controls) or in a sub-session, whose conversation belongs to its parent.
- **The question.** It says what comes back:
  - the conversation after the message is removed and the message returns to the message field;
  - the files that go back, counted and listed (up to five names, then "and N more"), and that only files in this
    session's folder go back;
  - the files that stay as they are because a sub-session of the same folder changed them too, and the files that stay
    because you changed them by hand after the agent's turn, each counted and listed apart under a caption that says why
    (the list of files that go back is captioned only when another list exists);
  - when no later turn recorded a file change, that only the conversation goes back and the files stay;
  - when the session is running, that Molly stops the current turn first.
  The server previews the plan (`GET /api/session/:id/revert/preview?messageID=`, the same `SessionRevert.analyze` that
  stage runs, changing nothing in the working copy), so the counts in the question are the ones the line after the rewind
  repeats. The line counts the files the restore really changed, so if one was already as it was, the line says fewer;
  it is the one that tells the truth.
- **Blocked.** When a sub-session of the same folder is still working, there is no question: a message says which
  sub-session it is and to wait for it or stop it, and the rewind does not start (see below).
- **After.** The message and everything after it leave the conversation, the text of the message is in the composer, and
  a line stands where they were: "Rewound to your message", how many files were put back, how many stayed (and why), and
  "Your next message makes this final", with an Undo.
- **Undo.** Until you send the next message the rewind is only staged on the server. Undo clears it: the messages and the
  files come back. A rewind made in this window also returns the draft you had before, so the message text is not left in
  the field to be sent twice; a rewind that came from elsewhere, or from before a reload, has no draft to return and Undo
  restores only the messages and the files. If you edited the returned text in the meantime, Undo leaves the field as you
  typed it. Likewise a file you changed after the rewind stays as you left it: Undo skips it, and a notice names the
  files it left (the `kept` list of the `session.revert.cleared` event).
- **Final.** Sending the next message commits the rewind: the server drops the rewound messages and their queued input,
  and the line goes.

The same machine serves the palette's Undo and Redo (one message further back, and all the way forward); they now show the
same line instead of upstream's toast, which said "Reverted" with a second Undo.

## Where the files come from

A turn records the snapshot it started from and the files it changed (`snapshot.start`, `snapshot.files` of the assistant
message). Staging a revert puts back each file that the turns after the boundary changed, from the earliest snapshot, and
leaves every other file alone, so an edit you made to an unrelated file since stays. Paths are checked before anything is
written (no `..`, no `.git`, nothing through a symbolic link). The preview endpoint runs the same plan without staging, so the question can say what will go back and what stays before it asks to go ahead.

What is not covered, and the question's wording follows it ("no file changes are *recorded*"):

- files the snapshot does not track (ignored by git, or outside the project);
- the extra folders of an environment, and any folder other than the session's own;
- a session in a project with snapshots turned off.

## Files you changed yourself

A file the agent's steps touched and that you changed after the first of them began was edited by you, and a rewind would
put back the tree from before the turn and lose that edit for good once the next message makes the rewind final, so the
file stays as it is. It is reported as `revert.edited`, listed under "Stay as they are: changed after the agent's turn", and
counted in the line after the rewind.

Your edit can fall anywhere after the file's first step: after the last step, or in the gap between two steps. A step starts
from the working copy as it is, so an edit made between steps ends up in the next step's start tree and in no step's file
list. The check therefore compares the end of each step with the start of the next one, and the end of the last step with
the working copy (`snapshot.files`), and a file that appears in any of those gaps from its first step on is yours. An edit
before the file's first step is safe: the restore target is that step's own start, which has the edit in it. The gaps are
compared once per step and not per file, and two equal trees (the usual case, a step starting where the last one ended)
cost nothing. A gap between two steps that cannot be compared, because the earlier step has no recorded end (a crash),
is unknown, and an unknown gap keeps the file: one more click for the person against a hand edit lost. The gap after the
last step is not treated so, since a turn that is still running has no end yet and a rewind stops it first.

A file that an earlier rewind already put back is checked the same way, except for its last gap: the working copy there holds
the restore, so that gap is compared with `revert.after` instead. A rewind to an earlier message after a rewind to a later
one therefore keeps a hand edit made between two steps, and leaves the file as the first rewind left it. A file with an
edit in a gap is never put back to the tree from before the first rewind either.

The server records the working copy right after the rewind put its files back (`revert.after`). Undo, and a repeated
rewind of the same session, compare against it: a file that differs from it was changed since, so it is not overwritten.
Undo names such files in a notice; a repeated rewind lists them under the same "changed after" caption. A revert recorded
before `after` existed has no such tree and behaves as before.

Both checks need snapshots: a project without them records no file changes, so there is nothing to put back or to protect.

## Sub-sessions and worktrees

A rewind does not touch the work of a sub-session in the same tree, and it waits for one that is still writing.

- **A sub-session in its own worktree** writes in another folder, which the parent's snapshots do not cover. Nothing of it
  is put back. A worktree is one of the project's `sandboxes`; a folder inside one is its own tree even when it sits
  inside the repository's folder.
- **A sub-session in the same tree** can write while the parent's step runs, and a step's `files` is the tree's change
  from its start to its end, so the child's edits land in the parent's list. Restoring them would undo the child's work.
  "The same tree" is nesting, not string equality: a child in a subfolder of the session's folder, or the session in a
  subfolder of the child's, reaches the same files (paths are normalized, and compared without case on macOS and Windows).
  `SessionRevert.plan` collects the files that sub-sessions (any depth) changed and leaves them out; they are returned as
  `revert.kept` and the line after the rewind says how many stayed. The rule is by file, not by line, so a file that both
  changed stays as it is, including the parent's own edit of it. That errs toward keeping work. Only sub-session steps that
  ended at or after the rewound message count: a step that finished before it cannot have written into the later turns.
- **A sub-session that is still working.** Its file list is written when its step ends, so until then its edits are not
  known to the rule. A rewind therefore waits: when a descendant of the same tree has a running execution, or its last step
  has no `completed` time and began less than fifteen minutes ago, the preview answers `blocked` (with the sub-session's id
  and title) and staging fails with `Session.BusyError` naming it. The UI shows the reason instead of the question. Two
  cases do not block, because waiting would never end: a step a crash left open for longer than that, and a step that ended
  without a file list (its snapshot failed). Their edits are then unknown to the rule, a limit of the snapshot data.
- **A background job of a sub-session.** A shell, a codemode script or a generation that a sub-session started in the
  background keeps writing after its execution and its step are over, and the file list of that step does not know about it.
  `SessionExecution.hasBackground(sessionID)` says whether such a job is running (a subagent is not one: it is a session of
  its own and is checked as one), and a descendant of the same tree that has one blocks the rewind exactly like a working
  sub-session does. A job that never ends, such as a dev server a sub-session left running, therefore blocks the rewind
  until the job is stopped. The preview then says `blocked.background: true` (the sub-session itself is idle), and the window
  lists the running jobs of that sub-session (the command of a shell, the title of the others, read from
  `experimental.job.list`) with a "Stop the tasks" button that cancels them (`experimental.job.cancel`) and asks the rewind
  question again. A sub-session whose own execution still runs gets the plain toast instead: wait for it or stop it from
  its conversation. The session's own background jobs are not checked, on purpose: the rewind belongs to that session, and
  the jobs it started are its own to keep or stop.

## Tests

- `packages/core/test/session-revert.test.ts`: a parent and two sub-sessions (same folder, own worktree) change files, and a sub-session that finished before the rewound message keeps nothing;
  staging puts back only the parent's, keeps the shared and the child's file, reports them in `kept`, and Undo restores the
  parent's edit with nothing of the child's touched. A grandchild with an open step blocks the preview and staging until
  its step ends, while a step left open long ago or one with no file list does not; a background job of a sub-session whose step is over blocks the preview and staging until the job ends; a hand edit after the turn stays (also on a repeated rewind), and so does one made between two steps of the agent; Undo leaves a file changed after the rewind and
  reports it on the event; Undo after a deeper rewind that left a hand-edited file still puts that file back to what it held before the first rewind (the agent's last write), and a gap between two steps with no recorded end keeps the file; a child in a subfolder counts, one in a sandbox does not.
- `packages/core/test/session-execution.test.ts`: `hasBackground` is true only while a job the session runs in the background (not a subagent) is running.
- `packages/server/test/session-revert.test.ts`: the preview route (files, unknown message, unknown session), `blocked`,
  and the stage route answering `SessionBusyError` for the working sub-session.
- `packages/app/e2e/regression/quiet-session.spec.ts` ("rewind to a message"): the question with and without files,
  the split lists with hand edits, the message instead of the question when a sub-session is working, Cancel, the rewind
  itself (messages hidden, text in the composer, the line's counts), Undo with the earlier draft and the notice for files
  it left, the next message committing, and no action in a sub-session. The mock server publishes the revert events a real one does, so
  these prove the UI and the requests; the files on disk are the core test's.
- Unit tests: `session-domain.test.ts`, `quiet/adapter/rewind.test.ts` (the wording).
- Lab: "Quiet/Kit transcript", "Message with an action".

Pictures for the pull request come from `quiet-rewind-shots.spec.ts` (`DD_SHOTS=<dir>`), the same way as the other Quiet
screens, both themes at 1440x900.
