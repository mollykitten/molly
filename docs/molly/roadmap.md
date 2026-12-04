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
- Environments: named setups like Claude Desktop presets, extra writable folders with their own worktree and branch, import from Claude (#41). See `environments.md`.
- Linked repos: read many, edit one (#19). See `linked-repos.md`.

### Self-improvement

- Learning loop, background review, memory stores, the Memory screen (#2, #15). See `self-improvement-plan.md`.

### Quiet UI

- Molly's own shell, measured against the mockups (#1, #10, #11, #28, #29). See `quiet-ui-plan.md`.
- Upstream UI deleted (#23, #24, #34). See `ui-cleanup.md`.
- Markdown in assistant replies, remote images as links (#33).
- Kanban and the automations inbox (#16). See `board.md`.
- Changes tab (diff, revert file or hunk) and a user terminal (#38). See `review-and-terminal.md`.
- Settings: Appearance, Models, Providers, Extensions, Shortcuts, Environments, Safety, Bench, About (#14, #34, #36). See `extensions.md`.
- Design steps 1–4: panel, `design_*` tools, the `design` agent, comments into the composer, Design mode (#6, #17).

### Security and privacy

- Permission modes as in Claude Code: Manual, Accept edits, Auto (a reviewer model), Bypass permissions, picked per session in the composer, default in Settings → Safety (PR pending: draft in `mollykitten/molly`, base `molly-base`). The sandbox and the hard boundaries hold in every mode. See `sandbox.md`.
- Privacy defaults: no upstream ids, no trace headers, `User-Agent: molly/<version>` (#30, #34).
- Agent processes cannot reach Molly's server API: launch secret, sandbox port deny, Code Mode route allowlist (#40). See `security-boundary.md`.

### Release

- CI/CD for a signed and notarized DMG (#26). See `release.md`. Not signed yet: the Apple secrets are pending.
- Unsigned 0.2.0 and 0.3.0 built and checked.

## In progress

- Nothing. The 0.3.0 build passed its check (11 pass, 0 fail, 1 not observable: the system notification; report in
  `~/dev/molly-smoke/0.3.0/REPORT.md`). Unsigned DMG in `~/dev/molly-dist/0.3.0-dmg/`.

## Left

### P0: daily driver

1. Sub-sessions inherit the parent's environment. Today a child gets a worktree of the main folder only, not of the extra folders.
2. A week of real use next to Claude Desktop, then fix what gets in the way. Owner: the user.

### P1: sharing the DMG

3. Apple setup: Developer ID `.p12`, App Store Connect API key, environment `molly-release`, five secrets, then a signed release run. Owner: the user (sessions never handle key material).
4. Disable upstream's workflows in the fork; `triage-pr-standards` rewrites our PR descriptions. Needs the user's go-ahead.
5. The Rust CLI still keeps a persistent server password (left open in #40). Check whether it ships at all.

### P2: features

6. Design: versions (step 5), Share (step 6), clean-room rewrites of the skill's reference pages (format, view-state, print, diagrams, craft, questions, shaders, brand; see `packages/plugin-design/skill/TODO.md`), a Settings entry for sending comments automatically. Scheduled after the 0.3.0 check.
7. What went with upstream's UI and is not back: interface language, servers and SSH, session tabs, mobile layout.
8. Russian localization.
9. Environments: setup script, environment variables, network policy; SSH and cloud targets.
10. Self-improvement: system prompt amendments (the "v14 → v15" screen, left out of the first version on purpose) and a measurement that the loop helps.

### P3: measurement and debt

11. Terminal-Bench run (#27, open): about $3–8 for the full run. The user starts it in that session's chat.
12. Advisor ideas: a reviewer from another model family, handoff instead of compaction, a process tray, best-of-N.
13. The classifier blocks `.pem` writes in benchmark tasks; make it an "Allow once" card instead.
14. Small findings from the checks:
    - Playwright hangs when stopping workers and exits 1 after all tests pass.
    - The sandbox decision log does not record Deny.
    - `electron-crash.test.ts` fails on macOS 27 with Electron 44 (same on upstream).
    - The built-in browser panel was blank in a CDP screenshot.
