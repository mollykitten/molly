# Review and terminal

What the side panel of a session offers for reviewing the agent's work and for working beside it. Both tabs are molly's
own view (Quiet look, English strings in the plugins' `en.ts`) over upstream's models: nothing about sessions, worktrees
or notifications lives here.

## Changes tab

`packages/gui-plugins/src/review/quiet/`. The Inspector's "Full diff" (and "+" → Changes) opens it.

- **Scopes.** Session (every turn, from the first user message), Last turn, Working tree and Branch. The session is the
  first view: a review is for what the agent did, not for what was already uncommitted. The first two read
  `GET /api/session/:id/diff` (`scope=session` or the default turn) with `until=working`: the files the range changed,
  compared with the working copy, so a file put back (or an edit of yours made since) is what the list shows. Without
  `until` the server compares the recorded snapshots and the list would never change after a revert. Working tree and
  Branch read `GET /api/vcs/diff`.
- **Diffs.** Unified or split, unchanged runs folded (a toggle shows them), headers that stick while a diff scrolls,
  syntax highlighting from the shared `@pierre/diffs` viewer. A card draws its diff only when it comes within a screen of
  the visible part of the stack, the viewer windows files past 200 lines, and a file past 1,500 changed lines starts
  folded.
- **Comments.** Selecting lines opens a comment; it goes to the composer as a file attachment (`＠file:line` with the
  comment). Nothing is sent until the reader sends the message.
- **Open in editor.** The file in the app the user picked last (`OpenInApp.File` in the plugin SDK); desktop only.
- **Revert a file.** After a question (the safe answer is focused, Escape cancels):
  - Session and Last turn: `POST /api/session/:id/restore` puts the file back from the snapshot taken before the range
    began, and removes a file the agent created. It takes the same `from`/`to`/`scope` as the diff, so the files of a
    diff restore to its "before" side. The server refuses while the session runs (409).
  - Working tree and Branch: the old side of the diff is written back. A new file cannot be removed that way, so it is
    not offered there.
- **Revert one change.** "N changes" lists each run of changed lines; reverting one writes the file with only that run
  taken out, and only while the file still is what the diff shows (otherwise: "the file changed after this diff was
  drawn"). Offered for complete (full-file) patches.

Narrow windows keep upstream's list view.

## Terminal tab

`packages/gui-plugins/src/terminal/`. "+" → Terminal, or the New terminal command.

- A real pty of the server (`persistentPty`), in the session's directory or worktree; several terminals, one tab each.
- Colors are the shell's tokens in both themes (`quiet-theme.ts`); copy and paste work as in upstream; Ctrl, Cmd or Shift click
  opens links (web links in the browser pane, with a question for a link whose label differs from its target).
- **Search.** Cmd+F (Mac) or Ctrl+Shift+F in the terminal: hits in the scrollback and the screen, Enter / Shift+Enter
  step through them, Escape closes.
- **Not an agent tool.** The terminal is the user's. No built-in tool reads it, and its output reaches the model only
  through "Send selection to chat", which puts the selection into the composer for the reader to send.
  `core/test/user-terminal-private.test.ts` fails when code that runs for the agent (core's tools, session and codemode,
  and the repository's own plugins) starts to call `persistentPty.read`. That is a guard, not a wall: the server still
  offers `experimental.terminal.read` to server plugins, so a plugin installed from outside could read a terminal. Closing
  that (a molly gate on the route and the plugin host) is a follow-up.

## API added

- `GET /api/session/:id/diff` takes `scope=session` and `until=working`.
- `POST /api/session/:id/restore` `{ from?, to?, scope?, files }` → 204.
- Plugin SDK: `OpenInApp.File`.
