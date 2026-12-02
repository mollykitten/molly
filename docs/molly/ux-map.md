# molly UX map: every feature on one surface

Status: draft for review. Written 2026-12-02 on top of `molly-base`.

molly's features are built in parallel branches, and each one draws its own UI. This file puts all of them inside the Quiet design: for every feature it says which screen and which element it lives on, what states it has, what the user can do, which branch implements it and whether the UI in that branch matches.

Canvas with the mockups: https://claude.ai/artifact/SvmBQcbxed17rMgSaTPkdW ("Molly: UI directions"). Screens 01 to 05 are the early directions. The Quiet screens are:

| # | Screen | Status |
| --- | --- | --- |
| 03 | Home and new session | agreed |
| 06 | Session: chat, collapsed tool rows, diff, approval card, Chat/Kanban | agreed, updated with sandbox and checks status |
| 07 | Focus and inspector: Changes, Checks, Plan, Team, Learned today, context meter | agreed, updated |
| 08 | Kanban | agreed |
| 09 | Appearance | agreed |
| 10 | Memory: What Molly learned, history, rollback, prompt edit as "later" | new |
| 11 | Design mode: chat plus canvas panel | new |
| 12 | Approvals: the one card system and its variants | new |
| 13 | Team: brain, roles, advisor, background subagents, routing, spend | new |
| 14 | Automations and inbox | new |
| 15 | Bench: runs and compare A vs B | new |

## Sources and how to read the "UI today" column

Read for this map: `docs/molly/*.md` in `molly-learn`, `molly-quiet`, `molly-sandbox`, `molly-judge`, `molly-bench`; the Molly Design plan (`kitten-canvas/docs/molly-design-plan.md`) and its hand-over note; PRs #1 and #2; targeted `git grep` in this tree for upstream features (automations, goal, queue, review, subagent bar, permission dock). Nothing was run. Statements about code say where they come from.

"UI today" has exactly these values:

- **matches**: the branch UI already looks and behaves like the mockup.
- **differs**: there is a UI, and it differs from the mockup in the way stated.
- **no UI yet**: the branch has commands, tools or files only.
- **design only**: nobody builds this yet; the mockup is the spec.
- **not checked**: not looked at.

## 1. One system for each overlap

### 1.1 One approval card

Every moment where the agent stops and needs a decision uses the same card (screen 12). The card is a place to decide, never a place to read a report.

Anatomy, top to bottom:

1. **Kind line.** An icon and a plain sentence, for example "Run a command", "Leave the sandbox", "Remember a skill", "Confirm the work is done". Right side, muted: where it comes from (`build · sandbox`, `judge`, `learn`, `advisor`).
2. **Subject.** What exactly is being decided. A command goes into a mono box. A skill shows its name and one sentence. A verdict shows the facts that led to it.
3. **Reason.** One muted line: why it asks. It comes from the source: the classifier rule reason, the judge's reasons, the learn evidence. Risk goes into this line in the warning color, never into an alarm banner.
4. **Actions.** Left to right: the affirmative action (accent fill), a scoped alternative (outline), the refusal (text). Same order everywhere.
5. **Marker.** A card that waits for the user has a 1px ring in the accent color. No glow, no halo.

Rules for the actions:

- The affirmative action says what happens: "Allow once", "Remember", "Accept as done". Never "OK".
- For a risky action the refusal is the default: "Deny" is the filled button, "Allow once" is the outline, and "Always" is not offered.
- A scoped alternative names its scope: "Always for flutter test", "Edit", "Send back".
- Every card resolves to a one-line row in the transcript ("Allowed once: flutter test", "Remembered: android-netswitch-race") so the decision stays in history.

Variants (source, subject, actions):

| Variant | Raised by | Subject | Actions |
| --- | --- | --- | --- |
| Run a command | Permission request (upstream `session-permission-dock.tsx`), shell, sandbox on | The command in a mono box. Reason line: "Runs in the sandbox: writes only in this worktree." | Allow once, Always for `<command>`, Deny |
| Leave the sandbox | `sandbox_escape` tool (molly-sandbox, mode `ask`) | The exact command and the agent's reason. Reason line: "Runs once, outside the sandbox, within 10 minutes." | Run once outside, Deny |
| Risky action | Classifier verdict `ask`: `git-force-push`, `rm-unresolved`, `dotfile-write`, `package-publish`, `prod-host`, `sudo`, `persistence` | The command and the rule that matched, in plain words | Deny (default), Allow once |
| Remember a skill | molly-learn candidate in the inbox | Skill name, one sentence, the evidence ("from: Tunnel drops on network switch") | Remember, Edit, Forget |
| Confirm the work is done | molly-judge verdict `needs_user` (including "not independently verified" and "rounds used up") | Verify results and the reviewer's reasons | Accept as done, Send back, Open checks |
| Advisor question | The brain and the advisor disagree and the brain asks the user to break the tie | The advice in the advisor's words and the brain's plan | Follow the advice, Keep the plan, Ask again |
| Prompt edit (later) | molly-learn step 6, prompt amendment v14 to v15 | The diff, evidence sessions, token delta | Accept, Reject, Ask the advisor |

Things that are **not** approval cards, because nobody has to decide:

| Event | Where it shows |
| --- | --- |
| Classifier `deny` or a sandbox block | Transcript row with the reason, for example "Blocked: recursive delete outside the worktree". No buttons. The model is told and adapts. |
| Judge `not_done` | Transcript row "Checks sent the work back, round 1 of 3" with the first reason. No buttons. Round 3 becomes the "Confirm the work is done" card. |
| Explicit "remember" or "forget" from the user | Transcript row "Remembered: ...", with Undo (molly-learn applies it at once and prints a rollback command). |
| Judge `done` | Transcript row "Checks passed" and the status in the header goes quiet. |

### 1.2 One place for everything waiting on the user

Everything that stops for the user shows up in two places and nowhere else:

1. **Kanban column "Waiting for you"** (screen 08), a card per session. The card carries the ask line and the primary action of the approval card, so simple decisions are made from the board.
2. **Inspector, section "Waiting for you"** at the top of the inspector of that session (screen 07), listing that session's open cards, oldest first.

The sidebar marks a session that waits with a ring on its mark (screen 06 sidebar already does), and the header of the board counts them ("2 waiting for you"). Nothing else counts, badges or pops up.

What lands there: permission and sandbox cards, an agent's question, a learn candidate, a judge verdict that needs the user, an advisor question, a failed automation run, an executor session that finished with a merge request to look at, a prompt edit (later).

### 1.3 Team: Mixture of Agents and the advisor

One section, **Team**, in the inspector (screen 07, a short version) and in full on screen 13. It lists the brain, each role with its model and state, the advisor, background subagents and executor sessions, then routing rules and spend. The advisor is a row in Team, never a separate window; "Ask the advisor" is a control on that row and on the Memory and approval cards that offer it.

### 1.4 Learn: Memory screen and Learned today

- **Learned today**: a section in the inspector (screen 07) and a one-line transcript row after a turn that proposed something ("Molly noted 1 thing", opens the section). Shows candidates of this session as a Remember card with Remember and Forget.
- **Memory** (screen 10): the full list, history from the ledger, rollback, pin, lock, and later prompt edits. Reached from the icon rail and the sidebar.

Both read the same inbox and ledger of molly-learn. Nothing is learned without a card; explicit "remember" is the one exception and shows an Undo row.

### 1.5 Design panel next to the chat

Screen 11. Design is a panel in the side region of the session, not a separate app: the chat stays on the left, the canvas panel on the right. The panel holds boards, versions, Play and Share in its own top bar, tweaks and comments in its right edge. A comment becomes a chip in the composer ("Board: Poster A, h1"), and "Send to agent" sends it.

### 1.6 Automations as kanban cards, and an inbox

Screen 14. The definitions of automations (at, every, cron, event) live on the existing Automations screen, restyled. Their runs are kanban cards: scheduled ones in Ideas ("every Fri 17:00"), a running one in In progress, a failed one in Waiting for you, a finished one in Done. An **inbox** holds results nobody has to decide on (a digest, a summary), each with Open and Dismiss, so the board stays about work.

### 1.7 Bench

Screen 15. A private developer tool: Settings, Developer, Bench. Lists runs, picks two, compares them task by task. It is not part of daily work and has no presence on the board.

### 1.8 Judge verdicts and sandbox status

- Judge verdicts are transcript rows (see 1.1) plus one status in the session header, text only: "Checks running", "Checks 2 of 3", "Checks passed", "Needs you". It is absent when the judge does not apply to the session.
- Sandbox is a second status in the header: "Sandbox on" with a shield icon, "Sandbox off" in the warning color when the mode is `off`, nothing about it is hidden. Clicking opens Settings, Safety.
- The inspector gets a **Checks** section listing the verify commands from `.molly/verify.json` with pass or fail and the last output line of a failed one.

## 2. Feature to surface

Branches: `molly-quiet` (PR #1), `molly-learn` (PR #2), `molly-design`, `molly-sandbox`, `molly-judge`, `molly-bench`; "upstream" means code that came with the OpenCode fork.

### 2.1 Look and shell

| Feature | Surface and element | States | Controls | Branch | UI today |
| --- | --- | --- | --- | --- | --- |
| Quiet theme (dark, light, tokens) | All screens, `quiet.json` tokens | dark, light, system | Appearance: Theme segment | molly-quiet | matches (colors); layouts follow in the next steps |
| Icons (round caps, stroke 1.8 on 24) | All screens | none | none | molly-quiet | matches |
| Name "Molly" and the cat icon | Window title, Dock, About | none | none | molly-quiet | matches (not packaged) |
| Live background (cats, whales, none) | Behind session and new session; settings on 09 | off, on, reduced motion (still frame) | Background segment, accent, field, density, creature brightness, Reset | molly-quiet (`ambient` plugin) | differs: settings rows are on the Preferences page, not on Appearance; no background on Home, Settings, Kanban |
| Home: mascot, "What are we doing today?", composer, chips, quick actions, status line | Screen 03 | idle, with recent sessions | Composer, project and model chips, "Continue: ..." | molly-quiet (plan) | design only (upstream wordmark still there) |
| Session restyle: header, user bubble, tool rows, diff, composer | Screen 06 | all message states | as upstream | molly-quiet (plan) | design only for layout; colors match |
| Chat / Kanban segment | Session header, `session.header` slot | chat, board | Segment | molly-quiet (plan, behind a flag) | design only |
| Inspector panel and icon rail | Screen 07 | open, closed | Inspector button in the header | molly-quiet (plan) | design only (rail needs a shell change) |
| Context meter "64k of 200k, cache 82%, $0.47" | Inspector footer and header counter | normal, near limit | none | upstream `context` plugin | differs: a tab and a header indicator exist; new meter is design only |
| Appearance page | Screen 09 | n/a | as above | molly-quiet | differs (see live background) |

### 2.2 Doing the work

| Feature | Surface and element | States | Controls | Branch | UI today |
| --- | --- | --- | --- | --- | --- |
| Permission prompt | Approval card "Run a command" (screen 12, in 06) | waiting, allowed once, always, denied | Allow once, Always for `<x>`, Deny | upstream (`session-permission-dock.tsx`) | differs: title "Permission required", buttons Allow once, Allow always, Deny; card styling is upstream's |
| Agent question | Approval-card family: question card with answer chips and free text; also in "Waiting for you" | waiting, answered | Answer chips, free text | upstream | not checked |
| Sandbox: on, off, ask | Header status, Settings, Safety page, approval cards | on, ask, off (warning), unsupported OS (warning) | Mode segment, network switch, writable and denied paths | molly-sandbox | no UI yet |
| Sandbox escape | Approval card "Leave the sandbox" | waiting, allowed once, denied | Run once outside, Deny | molly-sandbox | no UI yet |
| Classifier verdicts | Risky-action card (ask); transcript row (deny) | ask, deny, allow (silent) | Deny, Allow once | molly-sandbox | no UI yet |
| Decision log (`decisions.jsonl`) | Settings, Safety: "Recent decisions", a list with time, rule, verdict, command | n/a | filter by verdict, open the file | molly-sandbox | no UI yet |
| Steer and queue | Composer: queued messages above the field; sending while the agent works offers Steer or Queue | queued, delivered, steering | Steer now, Remove from queue, reorder | upstream (`queue-panel.tsx`) | not checked (restyle by CSS) |
| Revert | Transcript: "Revert to here" on a user message; Inspector Changes: revert per file | available, reverted (row "Reverted 2 files", with Undo) | Revert, Undo | upstream (session commands) | not checked |
| Comments in the diff | "Full diff" opens the review tab; comments attach to the composer as a chip "2 comments" | draft, attached, sent | Add comment, Send to agent | upstream (`review` plugin) | not checked |
| Goal (`/goal`) | Header status "Goal: 2 of 4", Plan section heading in the inspector | active, paused, complete, failed | Pause, Resume, Clear | upstream (`goal` plugin) | differs: has its own icons (active, paused, complete); the header text is design only |
| Search past sessions | Search field at the top of the sidebar; results as session rows with a match line | idle, results, empty | type, open | upstream (flag `sqlite_fts`, on in molly) | not checked |

### 2.3 Judging the work

| Feature | Surface and element | States | Controls | Branch | UI today |
| --- | --- | --- | --- | --- | --- |
| Judge status | Session header text next to the sandbox status | running, round n of 3, passed, needs you, off | click opens Checks | molly-judge | no UI yet |
| Verdict rows | Transcript: "Checks sent the work back, round 1 of 3", "Checks passed" | not done, done | expand to see reasons | molly-judge | no UI yet |
| Needs the user | Approval card "Confirm the work is done" (also in Waiting for you) | waiting, accepted, sent back | Accept as done, Send back, Open checks | molly-judge | no UI yet |
| Verify results | Inspector section "Checks" | running, passed, failed, timed out, not run | Run again, open output | molly-judge | no UI yet |
| Verify profile `.molly/verify.json` | Settings, Safety, "Checks" block: command list with required flag and timeout; "Propose a profile" (`/judge init`) | valid, invalid (warning), changed during run (warning) | Edit commands, Propose a profile | molly-judge | no UI yet |
| Judge settings | Settings, Safety: mode (executors, always, off), reviewer models, rounds | n/a | Mode segment, model list, rounds | molly-judge | no UI yet |

### 2.4 Team and sessions

| Feature | Surface and element | States | Controls | Branch | UI today |
| --- | --- | --- | --- | --- | --- |
| Mixture of Agents: brain and roles | Team section (07 short, 13 full) | thinking, running, waiting for you, done, failed, not called | Stop, change model, open | no branch found; roles are defined outside the repo | design only |
| Advisor (Kimi) | Team row, "Ask the advisor"; advisor-question card | not called, thinking, answered, disagrees | Ask the advisor, Follow, Keep the plan | no branch found | design only |
| Background subagents | Team section, "Running now" list; also activity chips in the composer | running, done, failed, stopped | Stop, open transcript | upstream (`subagent-bar.tsx`, `activity-chips.tsx`) | differs: bar above the composer, no Team section; the quiet plan shows only what exists (subagents and state) |
| Executor sessions (own worktree) | Kanban cards (In progress, Waiting for you, In review, Done); Team section "Sessions" | running, waiting, in review, done, failed | Open, Build, Accept, Archive | not a feature branch; sessions exist upstream | design only for cards; kanban plan in molly-quiet |
| Routing rules | Team section, "Routing": one line per rule | active | Edit | no branch found | design only |
| Spend by model | Team section footer; header counter shows the session total | n/a | none | upstream context data | design only |

### 2.5 Learning and memory

| Feature | Surface and element | States | Controls | Branch | UI today |
| --- | --- | --- | --- | --- | --- |
| Candidates (propose, `/learn`) | Remember card in Inspector "Learned today"; Memory "Waiting for approval" | staged, approved, rejected, expired | Remember, Edit, Forget | molly-learn | no UI yet (UI is plan step 5; commands `/learn list`, `show`, `approve`, `reject` exist) |
| Explicit remember and forget | Transcript row with Undo | applied, undone | Undo | molly-learn | no UI yet |
| Learned skills | Memory, list: name, one sentence, source session, uses | active, new, pinned, locked, rolled back | Edit, Pin, Lock, Delete | molly-learn | no UI yet (`/learn skills`, `pin`, `lock`) |
| History from the ledger | Memory, "History": time, what changed, who approved | applied, rolled back, restored | Roll back one entry, Restore a snapshot | molly-learn | no UI yet (`/learn history`, `rollback`, `restore`) |
| Learn settings | Memory, "Settings" block: review model, daily token cap, folders that never learn | n/a | model, cap, folder list | molly-learn (`learned/config.json`, `MOLLY_LEARN_MODEL`, `MOLLY_LEARN_DAILY_TOKENS`) | no UI yet |
| Prompt amendments v14 to v15 | Memory, "Prompt edits": shown as later, with the diff; approval card "Prompt edit" when built | proposed, accepted, rejected, rolled back to vN | Accept, Reject, Ask the advisor | molly-learn plan step 6 | design only |
| User facts and project memory | Memory, "Facts" | pending, active | Edit, Delete | molly-learn plan (step 3) | design only |

### 2.6 Design, automations, bench

| Feature | Surface and element | States | Controls | Branch | UI today |
| --- | --- | --- | --- | --- | --- |
| Design panel | Screen 11, side region of the session | empty, drawing, checking, ready, error | Open Design, board picker, versions, Play, Share | molly-design | differs: a side-region panel with the viewer in an iframe exists; a wider panel and an own screen need an app change; comments to composer are not delivered yet |
| Design comments | Pins on the canvas, thread list, composer chip, "Send to agent" | open, sent, resolved by the agent | Add, Send to agent, Resolve | molly-design (step 4) | no UI yet (delivery stub) |
| Design tweaks | Right edge of the panel: accent swatches, range sliders from `data-props` | n/a | swatch, slider | molly-design (viewer) | matches the viewer's own inspector |
| Agent artifacts (flag `artifacts`) | Transcript row "Artifact: name", opens in the side region | ready | Open | upstream (flag on in molly) | not checked |
| Automations: definitions | Automations screen (`/automations`), restyled: name, trigger (at, every, cron, event), next run, last result | scheduled, running, paused, failed | Run now, Pause, Edit, Delete | upstream (`packages/app/src/automations`) | differs: exists with its own look; Quiet restyle is design only |
| Automation runs on the board | Kanban cards with a calendar glyph | scheduled (Ideas), running, failed (Waiting), done | Open, Run again | upstream data, board not built | design only |
| Inbox | Screen 14, right column; icon rail item with unread count | unread, read, dismissed | Open, Dismiss, Dismiss all | none | design only |
| Bench | Screen 15: Settings, Developer, Bench | running, finished, failed task, dry run | New run, pick A and B, Compare, Open transcript | molly-bench | no UI yet (CLI `bun bench/run.ts run`, `compare`) |
| Experimental flags | Settings, Developer: read-only list with the source of each default | on, off | none | molly-judge (`docs/molly/flags.md`) | no UI yet |

## 3. Rules

These apply to every branch. If a screen needs something that is not here, add it here first.

### Naming

- Sentence case everywhere. Only the first word and proper names are capitalized: "Waiting for you", "Leave the sandbox". Never "Waiting For You".
- No uppercase labels, no letter spacing, no numbered eyebrows.
- The user's words, not the system's: "Remember", "Forget", "Allow once", "Roll back", "Send back". Not "approve candidate" or "escalate".
- Roles keep their names: brain, scout, researcher, implementer, verifier, code-reviewer, advisor. Models are shown as "Opus 5.5", "Sonnet 5.5", "Kimi K3.1 Pro".
- Kanban columns are exactly: Ideas, In progress, Waiting for you, In review, Done.
- Every user-visible string goes through i18n. English first; Russian follows through the locale files.
- No em-dashes in UI text; use a period or a comma.

### States

Every long-running thing (session, subagent, automation run, check, bench run) uses the same five states plus two:

| State | Word shown | Icon | Color |
| --- | --- | --- | --- |
| Not started or scheduled | "Not started", "Scheduled, Fri" | empty circle | muted |
| Running | "Running", with what it does | circle with an arc | text-2 (neutral) |
| Waiting for you | "Waiting for you" | circle with a dot | accent |
| Done | "Done", "Passed" | circle with a check | ok (the accent, darker in light theme) |
| Failed | "Failed", "Timed out" | circle with a cross | del (warm red) |
| Paused or stopped | "Paused", "Stopped" | circle with two bars | muted |
| Needs attention, not blocking | "Warning" text, e.g. "Sandbox off" | triangle | warn (amber) |

A state is always icon plus word. Color is never the only signal, and the dark and light values differ in lightness as well as hue.

### Colors for states

- Tokens come from the Quiet canvas (`--accent`, `--ok`, `--del`, `--warn`, `--muted`, `--line`). One accent per screen; the user's choice from Appearance applies everywhere.
- Accent means "this is for you": a waiting card's ring, the affirmative button, the Waiting for you column title. Do not use it for decoration.
- Red is only for failure and for removed lines in a diff. Amber is only for risk and warnings.
- No glows, halos, blurred shadows or gradient fills on state markers.

### Iconography

- One family, stroke 1.8 on a 24 grid, round caps and joins (1.5 on a 20 grid, 1.2 on a 16 grid), `currentColor`. The molly-quiet restyle already does this for the catalog.
- State icons are the circle family above. Features keep one icon each across the app: shield (sandbox), check-in-circle (checks), memory node (Memory), people (Team), calendar (automations), tray (inbox), chart bars (bench), layers (Design).
- Icons never carry meaning without a word next to them, except in the icon rail and the header buttons, which have an `aria-label`.
- Dots as ornament are not used. A 6px dot marks the active session in the sidebar and nothing else.

### Surfaces and shapes

- Containers are used only when they separate an object that can be acted on: the composer, an approval card, a kanban card, the inspector. Everything else is plain text and spacing with hairlines.
- Radius scale: 10 for buttons and fields, 14 for cards, 18 for the composer and the inspector. No pills, no tag chips: a state is text with an icon.
- Buttons: filled accent for the one affirmative action, outline for alternatives, plain text for refusals. One filled button per card.
- Mono (JetBrains Mono) for commands, paths, ids, numbers, and costs. Inter for everything else.

### Behavior

- Anything that waits on the user shows up in "Waiting for you" (kanban plus inspector) and nowhere else.
- A decision always leaves a one-line row in the transcript.
- Settings that change safety (sandbox mode, judge mode) are changed only from Settings, Safety, never from a card. A card can allow one thing once.
- Slash commands (`/learn`, `/judge`, `/goal`) are shortcuts to a surface that also exists as UI.
- Motion: state changes fade in under 200 ms with ease-out; nothing animates on keyboard actions; reduced motion collapses everything to an instant change. The live background keeps its own rules.

## 4. Open questions for the user

1. **Glows in the agreed screens.** The mockups for 03, 06, 07 and 08 have a glow around the accent dot and around the approval card in dark theme, which breaks the no-glow rule. The new boards have none, and the card on 06 now follows the new system. Remove the rest from 03, 06, 07 and 08?
2. **Settings, Safety.** Sandbox, classifier decisions, judge mode and verify profile need one settings page. It is described here but not mocked. Mock it next?
3. **Sandbox is not bundled.** `molly-sandbox` is loaded by path and can be turned off by a project config; the plugin README says official plugins are not bundled. Do we make it built in and guarded (a core edit)? The header status assumes yes.
4. **Permission copy.** Upstream says "Permission required, Allow once, Allow always". The mockup says "Allow, Always for X". This map uses "Allow once" and "Always for X". Agree?
5. **Where does the advisor question come from?** No branch implements the advisor flow. The card assumes the brain can ask the user to break a tie. Is that the intended behavior, or is the advisor only ever called silently?
6. **Mixture of Agents has no branch.** Roles and routing rules exist only in the user's own setup. Should the Team section read roles from a molly config file, and who writes the routing rules?
7. **Inbox storage.** Inbox items need a store. Local to the machine, or shared with remote servers?
8. **Prompt edits.** Shown as "later" on Memory. Keep them out of the first Memory release?
9. **Design as a screen.** The Design panel fits the side region only; the wide version in the mockup needs an app change (a new route). Do we do the app change, or ship the panel first?
10. **Bench location.** Settings, Developer is proposed. Alternative: a hidden screen reachable from the command palette only.

## 5. Not verified

- Nothing in this document was run. The branch UIs were read from docs and plans, not from the running app.
- No branch for Mixture of Agents or the advisor was found among the local and origin branches; roles may live outside this repository.
- "Not checked" rows were not opened in the code beyond a file listing.
- The new canvas boards were written without rendering them, so layout problems on the canvas are possible.
