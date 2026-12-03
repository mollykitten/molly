# Board and inbox

Screens 08 (Kanban) and 14 (Automations and inbox) of the Quiet mockups, on real data. Code: `packages/app/src/quiet/{board,automations,adapter}`; the local store: `packages/core/src/plugin/molly/board*.ts` with the RPC in `packages/schema/src/molly-board.ts`.

## Opening them

- **Board.** The Chat/Kanban segment of the session header switches the window to the board. The page stays mounted underneath, so Chat returns to it as it was. Opening a card's session, or any other navigation, leaves the board. The board has no navigation of its own (as in 08).
- **Automations and inbox.** `/automations` is the Quiet screen in every theme and at every width: the shell mounts molly's own chrome for this route unconditionally, and there is no upstream fallback. The rail of the focus screen (07) and of this screen has five buttons: new session, sessions, memory, inbox, automations. The mockup of 07 predates 14 and shows three; the fidelity fixture of 07 still passes three.

## Columns

One pure function decides (`quiet/adapter/board-map.ts`, `columnOf`), first match wins:

| Column | Cards |
| --- | --- |
| Waiting for you | A session with a pending permission or question, a failed run (not yet read), a session the judge parked (`needs_user`), an automation whose last run failed (a failing shell run does not pause the schedule; it waits until a run succeeds) |
| In progress | A busy session (an executor is a session in its own worktree; a root counts as busy while any child is), a running automation |
| In review | A session whose `metadata.review` is set (below) |
| Done | Finished and unread; or an executor that succeeded in the last 7 days. The newest 12 show, the count says how many there are |
| Ideas | Ideas of the local store, and active automations with their trigger ("scheduled, Fri") |

A read conversation, an old finished run, a read failed run and a paused automation are not on the board.

Cards show title, `project · branch`, state, cost or time, and for a waiting session the agent's question. The primary action of a waiting permission card is `waitingAction` (`adapter/approval.ts`): the inline card's own primary answer, given through the same `inbox.decide` as the dock and the inline card, so the risky and sandbox variants read the same. A question, a judge verdict and a failed automation get "Open" only: answering them needs the session's own UI.

### Signals the base does not have

- **Judge.** Read from the session's messages: the last user message from the judge (`metadata.source = "judge"`) with `parked: true`, with nobody having spoken since. Messages that were never loaded say nothing, so a session you have not opened this run is not marked.
- **In review.** There is no pull request or merge request data anywhere in the base. The contract: `session.metadata.review = { label, comments?, added?, removed? }` (`label` such as `MR !212`). Whatever opens the request for the work, an executor or a hook, sets it. Until something does, the column stays empty.
- **A running automation.** The engine records no running state. A run that starts a session (`ses_<automation>_<run>`) shows as running while that session is busy; shell and code runs never do.

## Inbox

Results of automation runs that nobody has to decide on, kept in `$MOLLY_HOME/board/state.json` by the `molly.board` plugin on the app's own server, together with the ideas. Waiting items (every card of Waiting for you) are listed first, live, and are not stored.

- The window stores a run when it sees one finish after its cursor (`localStorage`, set to "now" the first time, so history does not flood a new inbox). A run that finished while the app was closed is picked up at the next start, but only the last run of each automation. The store takes a run once (key = automation and run count) and never takes back one that was dismissed.
- A failed run is not a result; it waits on the board.
- Dismiss, Dismiss all and Open (which marks the result read and opens the automation's creating session) go through the plugin's RPC.

## Automations

Rows come from the engine (`experimental.automation.list`), restyled. Only what the API has is offered: Pause, Resume, "Fix in session" (the upstream flow that opens a draft with the failure), Open. There is no "Run now" or "Stop" in the engine, so the artboard's labels appear in the fixture only. New automation opens the upstream flow (a draft with `/automation`).

## Deviations from the artboards

- Artboard 08 is set in Geist; the rest of the canvas and the Quiet rules use Inter and JetBrains Mono. The app keeps Inter. Measured: rendering 08 with Inter changes no card or column box (the heading's text width moves by 12px, which is why no key box depends on it).
- The rail has no unread badge, as in 14; the count is in the inbox heading.
- The fixtures that the fidelity suite measures hold the artboards' content, including the inbox that shows no waiting items; on real data waiting items come first.

## Upstream UI these screens replace (done in the cleanup branch, see `ui-cleanup.md`)

Nothing was deleted in the board branch. Safe to remove once this and the other Quiet branches have merged, in this order of confidence:

- `packages/app/src/automations/view.tsx`, `automations.css`, `code-block.tsx`, and `UpstreamAutomationsScreen` in `automations/route.tsx` (no longer routed). Keep `model.ts` (the controller the Quiet screen and the board use), `source.ts` and `format.ts`.
- The upstream chrome behind `/automations`: `Titlebar` and the vertical tabs sidebar are no longer shown on that route (the Quiet shell has been mounted for it unconditionally); `shell/shell.tsx` keeps the titlebar mounted out of sight for its tab state.
- `packages/app/src/shell/titlebar/inbox.tsx`, `inbox-card.lab.tsx`, `inbox-list.lab.tsx`: the experimental Inbox sidebar. Its job (what waits for you, across sessions) is now the board's Waiting column and the inbox. **Keep** `inbox-model.ts` and its machines (`inbox-*-machine.ts`, `inbox-archive.ts`, `inbox-cutoff.ts`, `inbox-successor.ts`, `inbox-working.ts`): the Quiet navigation and the board read sessions through `createSessionInbox`.
- The "Automations" utility entry of upstream's home sidebar (`home/projects/view.tsx`, `HomeAutomationsEntry`): its target route is the Quiet screen now, but upstream's home may be replaced by Quiet's, so check before removing.
