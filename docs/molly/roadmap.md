# Molly roadmap

What is done, what is in progress, and what is left, in priority order. Updated 2026-12-05. PR numbers are in
`mollykitten/molly`; every PR listed as done is merged into `molly-base`.

Update this file when a PR lands or a priority changes. A session that picks up an item links its PR here.

## Done

### Foundation

- Fork of OpenCode, brand "Molly by kitten.software", English-first code and UI.
- Molly is the default agent; `base.md` sits under every agent; clean-room prompts (#9, #12).
- Command sandbox with a permission classifier and "Allow once" cards (#7). See `sandbox.md`.
- Independent judge for finished work (#3). See `judge.md`.

### Models

- Claude subscription through the `claude-agent` provider; the SDK reports its own entrypoint (#21, #22). See `claude-agent.md`.
- Explicit model routing and spend caps (#20). See `routing-and-spend.md`.
- Per-model profiles for open models (#18). See `model-profiles.md`.
- Settings → Models: one screen for which model does what (#25). See `models-settings.md`.

### Team and sessions

- Brain, roles and advisor (#8). See `team.md`.
- Sub-sessions started by the brain, nested in the sidebar (#39).
- Where a session runs: a new worktree per session, safe removal on archive; notifications and the Dock badge (#37). See `session-worktrees.md`.
- Project settings (were environments, #41): extra writable folders with their own worktree and branch, worktree and base branch defaults, default model and effort, import of Claude Desktop presets, one-time migration of old environments. See `projects.md`.
- Linked repos: read many, edit one (#19). See `linked-repos.md`.

### Self-improvement

- Learning loop, background review, memory stores, the Memory screen (#2, #15). See `self-improvement-plan.md`.

### Quiet UI

- Molly's own shell, measured against the mockups (#1, #10, #11, #28, #29). See `quiet-ui-plan.md`.
- Upstream UI deleted (#23, #24, #34). See `ui-cleanup.md`.
- Markdown in assistant replies, remote images as links (#33).
- Kanban and the automations inbox (#16). See `board.md`.
- Changes tab (diff, revert file or hunk) and a user terminal (#38). See `review-and-terminal.md`.
- Settings: Appearance, Models, Providers, Extensions, Shortcuts, Projects, Safety, Bench, About (#14, #34, #36). See `extensions.md`.
- Design steps 1–4: panel, `design_*` tools, the `design` agent, comments into the composer, Design mode (#6, #17).

### Setup and import

- First-run setup (#46: six steps, skippable, "Run setup again" in About) and the import of a Claude Code setup (CLAUDE.md, agents,
  skills of the user and of enabled plugins, MCP servers, presets) as copies in `$MOLLY_HOME`. See `claude-import.md`.
  Molly no longer reads `~/.claude` live under its own brand.

### Security and privacy

- Permission modes as in Claude Code: Manual, Accept edits, Auto (a reviewer model), Bypass permissions, picked per session in the composer, default in Settings → Safety (#47, draft until merged). The sandbox and the hard boundaries hold in every mode. See `sandbox.md`.
- Privacy defaults: no upstream ids, no trace headers, `User-Agent: molly/<version>` (#30, #34).
- Agent processes cannot reach Molly's server API: launch secret, sandbox port deny, Code Mode route allowlist (#40). See `security-boundary.md`.

### Release

- CI/CD for a signed and notarized DMG (#26). See `release.md`. Not signed yet: the Apple secrets are pending.
- Unsigned 0.2.0 and 0.3.0 built and checked.

## In progress

- Batch 1 of the daily-driver work (P0 items 1, 4, 5, 6), one session each. Batch 2 (items 7, 8, 9, 2) starts when it lands.

The 0.3.0 build passed its check (11 pass, 0 fail, 1 not observable: the system notification; report in
`~/dev/molly-smoke/0.3.0/REPORT.md`). Unsigned DMG in `~/dev/molly-dist/0.3.0-dmg/`.

**Rule for P0 (user's decision, 2026-12-05): parity with Claude Code.** Where Claude Code (desktop Code tab) has the
feature, Molly behaves the same way; Molly's own look (Quiet) stays.

## Left

### P0: daily driver

0. **Defaults on OpenRouter, no Claude** (user's decision, 2026-12-06). Out of the box, one OpenRouter key gives the brain, every slot, the team roles and the Auto reviewer a model, and the app's defaults name no Claude model; Claude Agent is an option for people with a subscription, mapped to Claude but not a default. Models, prices and reasons: `models-settings.md` ("Defaults out of the box"); spend warnings by default (no hard cap unless the person sets one) and the Auto reviewer's privacy routing (`data_collection: deny`): `routing-and-spend.md`, `models-settings.md`. Data, copy and the OpenRouter provider plugin are done; the UI half (OpenRouter block first in onboarding, the "Connect OpenRouter" hint on the Models page) waits for the `molly-ui-kit` rebuild. The choice rests on the public catalog and leaderboards, not on a measured run: replace it with `bench/` results.
1. **Plan mode in the Shift+Tab cycle**, as in Claude Code: read-only work, a plan the user approves, then execution. The permission modes it joins (Manual, Accept edits, Auto, Bypass) are done (#47); the cycle skips Bypass until it is chosen from the menu.
2. Sub-sessions inherit the parent's extra folders. Today a child gets a worktree of the main folder only, not of the extra folders.
3. A week of real use next to Claude Desktop, then fix what gets in the way. Owner: the user.
4. **Onboarding, and moving everything over from Claude Code.** A proper first-run flow: welcome, connect a model (OpenRouter first, an API key;
   the Claude subscription through `claude auth login` as an option), pick projects, default permission mode, theme. Then an
   import, offered in onboarding and later from Settings, that brings over what the user set up for Claude Code: the
   global CLAUDE.md, agents (`~/.claude/agents`), skills (`~/.claude/skills` and enabled plugins' skills), MCP servers
   (Claude Code and Claude Desktop configs), session presets (already in #41). Every item is listed and ticked by the
   user; nothing is read before they open the list; Claude's credentials and keychain are never read.
5. **Git and pull requests at parity with Claude Code.** Branch and PR state in the session header, commit and create PR
   from the session, CI checks and mergeability, fix CI, address review comments, resolve conflicts, merge on the user's
   word, the end-of-turn "next step" box with its actions. Draft PR #48 (`docs/molly/git-and-pull-requests.md`).
6. **The plan in a session at parity with Claude Code.** The task list pinned under the latest message, kept by the
   agent as it works; the end-of-turn recap; Plan mode (with item 1).
7. **Subscription limits.** How much of the Claude subscription window is left and what sessions cost on API keys; later
   Codex and the other subscriptions Molly connects. Shown where the user picks a model and in Settings.
8. **Start-up time.** 0.3.0 reached the home screen in about 15 s, 0.2.0 in about 8 s. Measure and fix.
9. **A sidebar for many sessions.** Groups and sections, pin, search across transcripts, unread marks, archive in bulk.

### P1: sharing the DMG

10. Apple setup: Developer ID `.p12`, App Store Connect API key, environment `molly-release`, five secrets, then a signed release run. Owner: the user (sessions never handle key material).
11. Disable upstream's workflows in the fork; `triage-pr-standards` rewrites our PR descriptions. Needs the user's go-ahead.
12. The Rust CLI still keeps a persistent server password (left open in #40). Check whether it ships at all.

### P2: features

13. Design: versions (step 5), Share (step 6), clean-room rewrites of the skill's reference pages (format, view-state, print, diagrams, craft, questions, shaders, brand; see `packages/plugin-design/skill/TODO.md`), a Settings entry for sending comments automatically, the raw `{{…}}` text in comment chips, the composer wrapping with the Design panel open. Brief ready; starts when the user says so.
14. What went with upstream's UI and is not back: interface language, servers and SSH, session tabs, mobile layout.
15. Russian localization.
16. Project settings: setup script, environment variables, network policy; SSH and cloud targets.
17. Self-improvement: system prompt amendments (the "v14 → v15" screen, left out of the first version on purpose) and a measurement that the loop helps.
18. Remote access from the phone (Claude's Remote Control has no Molly counterpart yet).

### P3: measurement and debt

19. Terminal-Bench run (#27, open): about $3–8 for the full run. The user starts it in that session's chat.
20. Advisor ideas: a reviewer from another model family, handoff instead of compaction, a process tray, best-of-N.
21. The classifier blocks `.pem` writes in benchmark tasks; make it an "Allow once" card instead.
22. Small findings from the checks:
    - Playwright hangs when stopping workers and exits 1 after all tests pass.
    - The sandbox decision log does not record Deny.
    - `electron-crash.test.ts` fails on macOS 27 with Electron 44 (same on upstream).
    - The built-in browser panel was blank in a CDP screenshot.
    - `quiet-fidelity/real-worktree.mjs` expects the home screen after `page.goto`, but the window restores its last route.
    - The system notification at the end of a turn has not been seen on a real install yet (check by hand).
