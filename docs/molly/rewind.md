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
  - the files that stay as they are because a sub-session of the same folder changed them too, counted and listed apart
    under their own caption (the two lists are captioned only when both exist);
  - when no later turn recorded a file change, that only the conversation goes back and the files stay;
  - when the session is running, that Molly stops the current turn first.
  The server previews the plan (`GET /api/session/:id/revert/preview?messageID=`, the same `SessionRevert.plan` that
  stage runs, changing nothing), so the counts in the question are the ones the line after the rewind repeats.
- **After.** The message and everything after it leave the conversation, the text of the message is in the composer, and
  a line stands where they were: "Rewound to your message", how many files were put back, how many stayed (and why), and
  "Your next message makes this final", with an Undo.
- **Undo.** Until you send the next message the rewind is only staged on the server. Undo clears it: the messages and the
  files come back. A rewind made in this window also returns the draft you had before, so the message text is not left in
  the field to be sent twice; a rewind that came from elsewhere, or from before a reload, has no draft to return and Undo
  restores only the messages and the files. If you edited the returned text in the meantime, Undo leaves the field as you
  typed it.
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

## Sub-sessions and worktrees

A rewind never touches the work of a sub-session.

- **A sub-session in its own worktree** writes in another folder, which the parent's snapshots do not cover. Nothing of it
  is put back.
- **A sub-session in the same folder** can write while the parent's step runs, and a step's `files` is the tree's change
  from its start to its end, so the child's edits land in the parent's list. Restoring them would undo the child's work.
  `SessionRevert.plan` collects the files that sub-sessions (any depth) of the same directory changed and leaves them out;
  they are returned as `revert.kept` and the line after the rewind says how many stayed. The rule is by file, not by line,
  so a file that both changed stays as it is, including the parent's own edit of it. That errs toward keeping work.
  Only sub-session steps that ended at or after the rewound message count: a step that finished before it cannot have
  written into the later turns. A step that has no file list (still running, or cut off before it recorded one) is not
  known to the rule, so its edits inside the parent's range are put back. That is a limit of the snapshot data.

## Tests

- `packages/core/test/session-revert.test.ts`: a parent and two sub-sessions (same folder, own worktree) change files, and a sub-session that finished before the rewound message keeps nothing;
  staging puts back only the parent's, keeps the shared and the child's file, reports them in `kept`, and Undo restores the
  parent's edit with nothing of the child's touched. It fails without the exclusion.
- `packages/app/e2e/regression/quiet-session.spec.ts` ("rewind to a message"): the question with and without files,
  Cancel, the rewind itself (messages hidden, text in the composer, the line's counts), Undo with the earlier draft, the
  next message committing, and no action in a sub-session. The mock server publishes the revert events a real one does, so
  these prove the UI and the requests; the files on disk are the core test's.
- Unit tests: `session-domain.test.ts`, `quiet/adapter/rewind.test.ts` (the wording).
- Lab: "Quiet/Kit transcript", "Message with an action".

Pictures for the pull request come from `quiet-rewind-shots.spec.ts` (`DD_SHOTS=<dir>`), the same way as the other Quiet
screens, both themes at 1440x900.
