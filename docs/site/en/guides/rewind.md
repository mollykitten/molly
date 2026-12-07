# Rewind

Rewind takes a session back to the state before one of your messages: the conversation after it disappears, your message returns to the message field, and the files the agent changed since then go back too.

![The Rewind to this message dialog](../images/rewind-light.webp){ .shot .only-light }
![The Rewind to this message dialog](../images/rewind-dark.webp){ .shot .only-dark }

## Rewind to a message

1. Hover your message, or move to it with `++tab++`. On a screen without hover the button is always visible.
2. Press **Rewind to here**.
3. Read the dialog **Rewind to this message?**. It says how many files go back (up to five names, then **and N more**), which files stay as they are and why.
4. Press **Rewind**. If the session is running, Molly stops the current turn first.

The button is not shown on a message that was not delivered yet, and not in a [sub-session](../concepts/sessions.md): its conversation belongs to the parent.

After the rewind, a line **Rewound to your message** shows how many files were put back and how many stayed. Your message is in the composer.

## Undo and make it final

The rewind stays staged until you send your next message. Until then, **Undo** brings back the messages and the files. If you changed the returned text, the field keeps your edit. A file you changed after the rewind is left alone, and **Rewind undone** lists it.

Sending the next message makes the rewind final, and the line goes away. The command palette has Undo and Redo for one message back and forward, on the same mechanism.

## What goes back

- Files the agent wrote after the chosen message go back to how they were before it.
- Only files in this session's folder go back. Files elsewhere stay as they are.
- A file you edited by hand after the agent's turn began, including between its steps, stays as it is. It is listed under **Stay as they are: changed after the agent's turn**.
- A file that a sub-session in the same folder changed also stays (**a sub-session changed them**). A sub-session in its own worktree is another folder and is not touched.

If no file changes are recorded after the message, the dialog says **Files stay as they are**, and only the conversation goes back.

## Limits

- Files outside the snapshots are not covered: ignored by Git, outside the project, or in a project with snapshots off. The same goes for extra folders of the environment.
- A sub-session still working in the folder blocks the rewind. The dialog **Can't rewind yet** asks you to wait or stop it. A background task of a finished sub-session blocks it too. Use **Stop the tasks** to end it. A task that never ends, such as a dev server, blocks until you stop it. Background tasks of the session itself do not block.
