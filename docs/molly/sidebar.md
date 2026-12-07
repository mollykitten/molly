# A sidebar for many sessions

Roadmap item 9, server part. Code: `packages/core/src/plugin/molly/sidebar*.ts`, the RPC in `packages/schema/src/molly-sidebar.ts` (`molly.sidebar`). The window part is a separate change.

## What lives where

| Thing | Where | Why there |
| --- | --- | --- |
| Sections (name, order, folded), which session is in which section, pins, manual unread marks | `$MOLLY_HOME/sidebar/state.json`, written whole and atomically under one lock | The same shape as the board and the git plugin. Session rows are upstream's; a Molly column on them would be an upstream edit and a migration. A file also keeps pins and sections out of `session export` and out of an agent's reach (agents may never write under `$MOLLY_HOME`). |
| The full-text index of transcripts | Upstream's `session_search` (FTS5, triggers on `session_v2`, `session_message`, `session_part`) behind the `sqlite_fts` flag, which Molly turns on | Already incremental: SQLite updates it on every write, and `SessionSearchBuild` reads old history once in the background. This change adds nothing to it. |
| Archive | The existing `session.archived` event | The sidebar drops the pin and the unread mark when a session is archived. Archiving itself is the window's own call: it also closes tabs and offers the worktree, which a server call could not. |
| Unread because an agent finished | The window's notifications and `session.time.idle` against `session.time.viewed`, as before | The sidebar's mark must agree with the Dock badge, so there is no second store. The file's `unread` is only the person's "mark as unread". |

A session that is deleted leaves no trace in the file. An archived session keeps its section (un-archiving puts it back) and loses its pin and unread mark.

## The RPC

`state`, `section.create | rename | collapse | remove | reorder`, `session.move | pin | unread`, `search`, and the `changed` event. Calls that name sessions take up to 200 ids. A new route stays closed to Code Mode (`api-policy.test.ts` pins it) and a shell command that names the RPC is refused for an agent (`reachesApi`, text only; the boundary is that the API is out of an agent's reach).

### Search

`search({ query, limit?, directory?, subagents? })` answers `{ status, progress?, results, truncated }`.

- **Query.** A plain query matches sessions that hold every word. Only the last word, and only when it has at least two characters, matches by prefix, so results follow the keystrokes while the finished words stay exact. A query with quotes, `*` or `AND`/`OR`/`NOT` goes to FTS5 as written when it is well formed. A half-typed one (`"abc`, `a AND`, `NOT`, `title:x`, an open bracket) is searched as its plain words instead, so it never fails and never reads as an index that is off. Accents are left to the index's tokenizer: it strips Latin accents only, so the query keeps Cyrillic `й` as it is.
- **Scope.** Every project on the server: `directory` narrows it, nothing else does. The window shows the matches of all projects, not only the one it has open.
- **Results.** Up to 20 sessions, up to 3 matches each, ranked by bm25. Each match has the message id to open (none for a title match), a snippet around the hit, and `ranges`: where the matched words are in the snippet. Ranges use the index's own folds (case, accents, extra letters) and a stem prefix, so `running` marks `runs`, and `resume` marks `Résumé`. Offsets are always in the original text.
- **Status.** `ready`; `building` with `progress` 0 to 1 while the index still reads history (results are what it holds so far); `off` when the flag is off, the build failed, SQLite has no FTS5, or the build has not made its first write.
- **Known limits.** The list is capped at 20 sessions; `truncated` is true only when the index has at least one more (the handler asks it for `limit + 1`), so a list of exactly 20 is not marked cut. There is no paging. Archived sessions are searched and marked `archived`; the window decides whether to show them. Assistant text is indexed once the message is finished. Tool output is not indexed.

### Speed

`packages/core/test/plugin/molly/sidebar-search-speed.test.ts` seeds 250 sessions with 12 messages each (about 1.5 KB a message, a small shared vocabulary so that every query matches every session, which is the slow case), builds the index and times the whole handler: the match, the message rows, the snippets, the highlight ranges and the archived lookup. `SIDEBAR_PERF_SESSIONS` changes the size. The test fails when p95 is 100 ms or more (250 ms when `CI` is set: a shared runner is several times slower than a laptop, so there it only guards against a collapse).

## The window

The Quiet sidebar draws one list from three sources: the window's sessions (the inbox, 200 root sessions per server), the RPC's sections, pins and manual unread marks, and the status the agents report. `packages/app/src/quiet/sidebar/arrange.ts` is the pure step that turns them into groups: Pinned first, then the sections in their order, then a group per project. A session shows once. Each project and section shows eight rows and offers the rest ("Show more"); the open session and any session waiting for you show past that limit, and the pins always show in full.

- **Rows.** The dot is the agent's status (working, waiting for you, failed). A bold title and an accent dot at the end mean unread: the agent finished while you were away, or you marked it by hand. The row menu pins, marks, moves to a section and archives.
- **Search.** The field asks every server's `search`, 150 ms after the last key. A result opens the session in a tab and scrolls to the message the words were found in (`#message-<id>`). While the index is still reading history the list says so, and the window asks again every two seconds. A server without an index says that instead of showing an empty list.
- **Select mode.** "Select sessions" in the list options puts a box on each row and a bar under the list: Pin, Move, Archive, Done. Archive goes one session at a time through the window's own archive (`inbox.archive`), so tabs and caches update; the sub-sessions of a chosen session go with it. A worktree a session made stays on disk.
- **Sections are per server.** A section of one server holds only that server's sessions. Folds of projects are kept in this window; a section's fold is kept in the server's file, like the section.

Limits for now: a search shows at most 20 sessions per server (no paging), and sections cannot be reordered by dragging (the RPC can).
